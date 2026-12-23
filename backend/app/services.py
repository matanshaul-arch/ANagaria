"""Configuration service: access checks, version-checked mutations, validation + quote evaluation."""
import hmac
import secrets

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import domain, pricing
from .db import CatalogModel, Configuration, ConfigurationVersion, Material, Quote, User, now
from .rules import active_rules
from .security import error


def material_codes(db: Session) -> set[str]:
    return set(db.scalars(select(Material.code).where(Material.active.is_(True))))


def can_read(conf: Configuration, user: User | None, guest_token: str | None) -> bool:
    if user is not None and (user.role == "admin" or conf.owner_id == user.id):
        return True
    return conf.owner_id is None and bool(guest_token) and conf.guest_token is not None and \
        hmac.compare_digest(conf.guest_token.encode(), (guest_token or "").encode())


def load_config(db: Session, config_id: str, user: User | None, guest_token: str | None, write: bool = False) -> Configuration:
    conf = db.get(Configuration, config_id)
    if conf is None or not can_read(conf, user, guest_token):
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


def current_rules(db: Session) -> tuple:
    return active_rules(db, "constraints"), active_rules(db, "pricing")


def _fixed_price(db: Session, cfg_data: dict) -> tuple[str, int] | None:
    model_id = cfg_data.get("model_id")
    model = db.get(CatalogModel, model_id) if model_id else None
    if model and model.fixed_price is not None and pricing.comparable(model.template) == pricing.comparable(cfg_data):
        return model.title, model.fixed_price
    return None


def evaluate(db: Session, data: dict, rules: tuple | None = None) -> dict:
    """Validation issues and authoritative quote for a configuration document. A list passes the rules it already loaded."""
    c_rule, p_rule = rules or current_rules(db)
    c = c_rule.data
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


def compare(db: Session, conf: Configuration, alternatives: list[dict]) -> dict:
    """Evaluate two independent copies. No configuration or version is written."""
    if len(alternatives) != 2:
        raise error(422, "invalid_comparison", "נדרשות שתי חלופות")
    c = active_rules(db, "constraints").data
    base = domain.parse(conf.data)
    options = []
    for alternative in alternatives:
        op, args = alternative["op"], alternative["args"]
        if op not in {"set_appearance", "update_cell", "set_dimensions", "apply_template"}:
            raise error(422, "invalid_comparison", "סוג שינוי לא נתמך")
        try:
            data = domain.dump(domain.apply_op(base, op, args, c, material_codes(db)))
        except domain.OpError as exc:
            raise error(422, "invalid_change", str(exc)) from exc
        options.append({"label": alternative["label"], "op": op, "args": args,
                        "data": data, **evaluate(db, data)})
    return {"version": conf.version, "options": options}


def mutate(db: Session, conf: Configuration, expected_version: int, op: str, args: dict,
           actor: User | None, source: str) -> Configuration:
    if expected_version != conf.version:
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. מרעננים לגרסה העדכנית.", version=conf.version)
    if op == "restore":
        version = args.get("version")
        if type(version) is not int or not 1 <= version <= conf.version:
            raise error(422, "invalid_change", "אין גרסה כזו לשחזור")
        args = {"data": version_data(db, conf.id, version)}
    c = active_rules(db, "constraints").data
    try:
        new = domain.apply_op(domain.parse(conf.data), op, args, c, material_codes(db))
    except domain.OpError as exc:
        raise error(422, "invalid_change", str(exc)) from exc
    data = domain.dump(new)
    result = db.execute(update(Configuration)
                        .where(Configuration.id == conf.id, Configuration.version == expected_version,
                               Configuration.locked == conf.locked)  # not submitted in the meantime
                        .values(version=expected_version + 1, data=data, updated_at=now()))
    if result.rowcount != 1:  # type: ignore[attr-defined]
        db.rollback()
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. מרעננים לגרסה העדכנית.")
    db.add(ConfigurationVersion(config_id=conf.id, version=expected_version + 1, data=data,
                                author_id=actor.id if actor else None, source=source))
    db.commit()
    db.refresh(conf)
    return conf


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
