"""Behaviour evals for Noa: Hebrew requests, each with the tool calls it should lead to.

A case passes when the design ends exactly as if the expected calls had been made. Comparing the design, not the
calls, accepts an equivalent path (two update_cell calls instead of one) and rejects any extra change.
Tools that only read are checked by name. Every case starts from a new design in a temporary database.
"""
import json
from pathlib import Path
from types import SimpleNamespace as NS

from tests import conftest  # noqa: F401  first: points the app at a temporary database, never dev.db

from app import agent, services
from app.db import SessionLocal

CASES = json.loads(Path(__file__).with_name("cases.json").read_text(encoding="utf-8"))
READ_ONLY = {"get_options", "get_order_status", "compare_designs"}
# USD per million tokens for claude-opus-5-5 (platform.claude.com pricing, 2026-11).
# shortcut: one model, fixed prices; update here when AI_MODEL or the price list changes
PRICE_MODEL = "claude-opus-5-5"
PRICES = {"input_tokens": 4.0, "output_tokens": 20.0, "cache_read_input_tokens": 0.2, "cache_creation_input_tokens": 5.0}


class Recorder:
    """Wraps the Claude client and keeps what each response asked for and cost."""

    def __init__(self, inner):
        self.inner, self.responses = inner, []
        self.beta = NS(messages=NS(create=self.create))

    def create(self, **kwargs):
        response = self.inner.beta.messages.create(**kwargs)
        self.responses.append(response)
        return response

    def calls(self) -> list:
        return [[b.name, b.input] for r in self.responses for b in r.content if b.type == "tool_use"]

    def cost(self) -> float:
        usages = [r.usage for r in self.responses if getattr(r, "usage", None)]
        return sum((getattr(u, k, 0) or 0) * price for u in usages for k, price in PRICES.items()) / 1_000_000


def build(case: dict, calls: list) -> dict:
    """A new design after the case's setup and the given tool calls."""
    with SessionLocal() as db:
        conf = services.create_config(db, None, case.get("category"), None)
        gateway = agent.Gateway(db, conf, None)
        for name, args in case.get("setup", []) + calls:
            gateway.run(name, args)
        return services.view(db, gateway.conf, guest_token=True)


def run_case(http, case: dict, claude) -> dict:
    """status is pass or fail, or error when Noa could not be reached, which says nothing about her behaviour."""
    recorder, conf = Recorder(claude), build(case, [])
    agent._client = recorder
    body = {"config_id": conf["id"], "message": case["say"], "selected": case.get("selected")}
    r = http.post("/api/v1/agent/chat", json=body, headers={"X-Guest-Token": conf["guest_token"]})
    out = {"id": case["id"], "calls": recorder.calls(), "cost": recorder.cost()}
    if r.status_code != 200:
        return {**out, "status": "error", "why": f"{r.status_code} {r.json().get('message')}", "reply": ""}

    reply, called = r.json()["reply"], {name for name, _ in out["calls"]}
    why = []
    stops = {x.stop_reason for x in recorder.responses} & {"refusal", "max_tokens"}
    if stops:
        why.append(f"stopped: {', '.join(stops)}")
    if r.json()["config"]["data"] != build(case, case["expect"])["data"]:
        why.append("the design is not as expected")
    missing = {name for name, _ in case["expect"]} & READ_ONLY - called
    if missing:
        why.append(f"not called: {', '.join(missing)}")
    if case.get("reply_has", "") not in reply.replace(",", ""):
        why.append(f"the reply lacks {case['reply_has']}")
    return {**out, "status": "fail" if why else "pass", "why": "; ".join(why), "reply": reply}


def report(cases: list, results: list) -> str:
    """Failures in detail, then the score. Errors are outside the score."""
    lines = []
    for case, r in zip(cases, results):
        if r["status"] != "pass":
            lines += [f"\n{r['status'].upper()} {r['id']}: {r['why']}", f"  said:     {case['say']}",
                      f"  expected: {json.dumps(case['expect'], ensure_ascii=False)}",
                      f"  called:   {json.dumps(r['calls'], ensure_ascii=False)}", f"  reply:    {r['reply']}"]
    count = {s: sum(r["status"] == s for r in results) for s in ("pass", "fail", "error")}
    graded = count["pass"] + count["fail"]
    score = f"{count['pass']}/{graded} ({100 * count['pass'] / graded:.0f}%)" if graded else "none"
    lines.append(f"\nScore: {score}" + (f", {count['error']} not graded because of errors" if count["error"] else ""))
    return "\n".join(lines)
