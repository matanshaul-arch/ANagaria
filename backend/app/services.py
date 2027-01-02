"""Configuration service: access checks, version-checked mutations, validation + quote evaluation."""
import hmac
import secrets

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import domain, packing, pricing, together
from .db import CatalogModel, Configuration, ConfigurationVersion, Material, Quote, User, now
from .rules import active_rules
from .security import error


def material_codes(db: Session) -> set[str]:
    return set(db.scalars(select(Material.code).where(Material.active.is_(True))))


def can_read(conf: Configuration, user: User | None, guest_token: str | None) -> bool:
    if user is not None and (user.role == "admin" or conf.owner_id == user.id):
        return True
    return conf.owner_id is None and bool(guest_token) and conf.guest_token is not None and \
        hmac.compare_digest(conf.guest_token, guest_token or "")


def load_config(db: Session, config_id: str, user: User | None, guest_token: str | None, write: bool = False,
                invite: str | None = None) -> Configuration:
    conf = db.get(Configuration, config_id)
    if conf is None or not (together.invited(config_id, invite) or can_read(conf, user, guest_token)):
        raise error(404, "not_found", "העיצוב לא נמצא")
    if write and conf.locked and not (user and user.role == "admin"):
        raise error(409, "locked", "העיצוב נשלח לבדיקת הנגר ולא ניתן לשנות אותו")
    return conf


def create_config(db: Session, user: User | None, category: str | None, model_id: int | None) -> Configuration:
    c = active_rules(db, "constraints").data
    if model_id is not None:
        model = db.get(CatalogModel, model_id)
        if model is None or not model.active:
            raise error(404, "not_found", "הדגם לא נמצא")
        data = {**model.template, "model_id": model.id}
    else:
        codes = sorted(material_codes(db))
        if not codes:
            raise error(503, "no_materials", "אין חומרים זמינים")
        cat = "walkin" if category == "walkin" else "wardrobe"
        data = domain.dump(domain.new_config(cat, c, "oak" if "oak" in codes else codes[0]))
    data = domain.dump(domain.normalize(domain.parse(data), c))
    conf = Configuration(id=secrets.token_urlsafe(12), owner_id=user.id if user else None,
                         guest_token=None if user else secrets.token_urlsafe(24),
                         model_id=data.get("model_id"), version=1, data=data)
    db.add(conf)
    db.add(ConfigurationVersion(config_id=conf.id, version=1, data=data, author_id=user.id if user else None, source="create"))
    db.commit()
    return conf


def _fixed_price(db: Session, cfg_data: dict) -> tuple[str, int] | None:
    model_id = cfg_data.get("model_id")
    model = db.get(CatalogModel, model_id) if model_id else None
    if model and model.fixed_price is not None and pricing.comparable(model.template) == pricing.comparable(cfg_data):
        return model.title, model.fixed_price
    return None


def evaluate(db: Session, data: dict) -> dict:
    """Validation issues and authoritative quote for a configuration document."""
    c = active_rules(db, "constraints").data
    p_rule = active_rules(db, "pricing")
    cfg = domain.parse(data)
    issues = domain.validate(cfg, c)
    quote = pricing.calculate(cfg, p_rule.data, c, _fixed_price(db, data))
    return {"issues": issues, "quote": {**quote, "pricing_version": p_rule.version}}


def view(db: Session, conf: Configuration, guest_token: bool = False) -> dict:
    out = {"id": conf.id, "version": conf.version, "data": conf.data, "locked": conf.locked, "saved": conf.saved,
           **evaluate(db, conf.data)}
    if guest_token and conf.guest_token:
        out["guest_token"] = conf.guest_token
    return out


def preview(db: Session, conf: Configuration, op: str, args: dict) -> dict:
    """The design after one operation, with its issues and quote. Nothing is written."""
    try:
        data = domain.dump(domain.apply_op(domain.parse(conf.data), op, args, active_rules(db, "constraints").data, material_codes(db)))
    except domain.OpError as exc:
        raise error(422, "invalid_change", str(exc)) from exc
    return {"data": data, **evaluate(db, data)}


def compare(db: Session, conf: Configuration, alternatives: list[dict]) -> dict:
    """Evaluate two independent copies. No configuration or version is written."""
    if len(alternatives) != 2:
        raise error(422, "invalid_comparison", "נדרשות שתי חלופות")
    options = []
    for alternative in alternatives:
        op, args = alternative["op"], alternative["args"]
        if op not in {"set_appearance", "update_cell", "set_dimensions", "apply_template"}:
            raise error(422, "invalid_comparison", "סוג שינוי לא נתמך")
        options.append({"label": alternative["label"], "op": op, "args": args, **preview(db, conf, op, args)})
    if options[0]["data"] == options[1]["data"]:
        raise error(422, "invalid_comparison", "שתי החלופות זהות")
    return {"version": conf.version, "options": options}


def mutate(db: Session, conf: Configuration, expected_version: int, op: str, args: dict,
           actor: User | None, source: str) -> Configuration:
    return mutate_all(db, conf, expected_version, [(op, args)], actor, source)


def mutate_all(db: Session, conf: Configuration, expected_version: int, ops: list[tuple[str, dict]],
               actor: User | None, source: str) -> Configuration:
    """Changes that belong together: all of them in one new version, or none."""
    if expected_version != conf.version:
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. מרעננים לגרסה העדכנית.", version=conf.version)
    c = active_rules(db, "constraints").data
    try:
        new, codes = domain.parse(conf.data), material_codes(db)
        for op, args in ops:
            new = domain.apply_op(new, op, args, c, codes)
    except domain.OpError as exc:
        raise error(422, "invalid_change", str(exc)) from exc
    data = domain.dump(new)
    unlocked = [] if actor and actor.role == "admin" else [Configuration.locked.is_(False)]
    result = db.execute(update(Configuration)
                        .where(Configuration.id == conf.id, Configuration.version == expected_version, *unlocked)
                        .values(version=expected_version + 1, data=data, updated_at=now()))
    if result.rowcount != 1:  # type: ignore[attr-defined]
        db.rollback()
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. מרעננים לגרסה העדכנית.")
    db.add(ConfigurationVersion(config_id=conf.id, version=expected_version + 1, data=data,
                                author_id=actor.id if actor else None, source=source))
    db.commit()
    db.refresh(conf)
    return conf


def suggest_packing(db: Session, conf: Configuration, expected_version: int, items: dict[str, int]) -> dict:
    """Task 24: what the design would look like, and cost, if the customer accepts the suggestion. Writes nothing."""
    if expected_version != conf.version:
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. מרעננים לגרסה העדכנית.", version=conf.version)
    if not any(items.values()):
        raise error(422, "empty_list", "ספרו לנו על פריט אחד לפחות")
    c = active_rules(db, "constraints").data
    cfg = domain.parse(conf.data)
    blocking = packing.blocking_issue(cfg, c)
    if blocking:
        raise error(422, "fix_first", f"קודם צריך לתקן את המידות: {blocking}")
    plan = packing.suggest(cfg, items, c)
    codes = material_codes(db)
    for step in plan["ops"]:
        cfg = domain.apply_op(cfg, step["op"], step["args"], c, codes)
    data = domain.dump(cfg)
    result = evaluate(db, data)
    if result["issues"]:  # never offer something that cannot be built
        raise error(422, "no_arrangement", "לא מצאנו חלוקה שאפשר לייצר במידות האלה")
    return {**plan, "version": conf.version, "data": data, "quote": result["quote"], "sizes": packing.SIZES}


def version_data(db: Session, config_id: str, version: int) -> dict:
    row = db.scalars(select(ConfigurationVersion).where(ConfigurationVersion.config_id == config_id,
                                                        ConfigurationVersion.version == version)).first()
    if row is None:
        raise error(404, "not_found", "הגרסה לא נמצאה")
    return row.data


def store_quote(db: Session, config_id: str, version: int) -> Quote:
    """Persist an immutable quote snapshot for an exact design version. Refuses invalid or unpriced designs."""
    data = version_data(db, config_id, version)
    result = evaluate(db, data)
    if result["issues"]:
        raise error(422, "invalid_design", "יש בעיות בעיצוב שצריך לתקן לפני השליחה", issues=result["issues"])
    q = result["quote"]
    if not q["available"]:
        raise error(422, "price_unavailable", "אין מחיר לעיצוב הזה כרגע", missing=q["missing"])
    quote = Quote(config_id=config_id, config_version=version, pricing_version=q["pricing_version"],
                  lines=q["lines"], total=q["total"], currency=q["currency"])
    db.add(quote)
    db.flush()
    return quote


def quote_view(quote: Quote) -> dict:
    return {"id": quote.id, "config_version": quote.config_version, "pricing_version": quote.pricing_version,
            "lines": quote.lines, "total": quote.total, "currency": quote.currency}
