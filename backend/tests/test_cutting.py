import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.permissions import (
    CUTTING_MATERIAL_MANAGE,
    CUTTING_READ,
    CUTTING_WORK,
    CUTTING_WRITE,
)
from app.core.security import hash_password
from app.db.database import Base, get_db
from app.main import app
from app.models import (
    Customer,
    CuttingFile,
    CuttingLine,
    Permission,
    Role,
    User,
    ZaloAccount,
    ZaloGroup,
)
from app.services.cutting_service import material_key
from app.services.rbac_service import sync_rbac

PASSWORD = "workshop-password"
ROLES = {
    "engineer": [CUTTING_READ, CUTTING_WRITE],
    "cutter1": [CUTTING_READ, CUTTING_WORK],
    "cutter2": [CUTTING_READ, CUTTING_WORK],
    "admin2": [CUTTING_MATERIAL_MANAGE],
}


@pytest.fixture
async def world(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "cutting_files_dir", str(tmp_path / "files"))
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    ids = {}
    async with factory() as db:
        await sync_rbac(db)
        account = ZaloAccount()
        db.add(account)
        await db.flush()
        for key, name, available in (
            ("c1", "Cơ khí Minh Phát", True),
            ("c2", "Công ty Hai", True),
            ("gone", "Nhóm đã mất", False),
        ):
            group = ZaloGroup(
                zalo_account_id=account.id,
                zalo_group_id=key,
                name=name,
                is_available=available,
                last_synced_at=datetime.now(UTC),
            )
            db.add(group)
            await db.flush()
            db.add(Customer(id=group.id, zalo_group_id=group.id, has_debt=True))
            ids[key] = group.id
        for key, codes in ROLES.items():
            role = Role(code=key.upper(), name=key, description="", is_system=False)
            role.permissions = list(
                (await db.scalars(select(Permission).where(Permission.code.in_(codes)))).all()
            )
            db.add(role)
            await db.flush()
            db.add(
                User(
                    email=f"{key}@zbridge.vn",
                    full_name={"engineer": "Lan", "cutter1": "Cắt 01", "cutter2": "Cắt 02"}.get(
                        key
                    ),
                    password_hash=hash_password(PASSWORD),
                    role_id=role.id,
                )
            )
        await db.commit()

    async def override():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override
    clients = []

    async def login(key: str, email: str | None = None) -> AsyncClient:
        client = AsyncClient(transport=ASGITransport(app=app), base_url="http://zbridge.test")
        clients.append(client)
        response = await client.post(
            "/api/auth/login", json={"email": email or f"{key}@zbridge.vn", "password": PASSWORD}
        )
        assert response.status_code == 200, response.text
        return client

    w = SimpleNamespace(
        factory=factory,
        ids=ids,
        eng=await login("engineer"),
        c1=await login("cutter1"),
        c2=await login("cutter2"),
        mgr=await login("admin2"),
    )
    w.materials = {}
    for name in ("Inox 304", "Thép CT3"):
        created = await w.mgr.post("/api/cutting/materials", json={"name": name})
        w.materials[name] = created.json()["id"]
    yield w
    for client in clients:
        await client.aclose()
    app.dependency_overrides.clear()
    await engine.dispose()


def line(w, material="Inox 304", thickness=2, quantity=3, note=None, **extra):
    return {
        "material_id": w.materials[material],
        "thickness_mm": thickness,
        "quantity": quantity,
        "note": note,
        **extra,
    }


async def upload(client, name="ban-ve.dxf", body=b"0\nSECTION\n"):
    response = await client.post("/api/cutting/files", params={"name": name}, content=body)
    assert response.status_code == 201, response.text
    return response.json()


async def make_order(w, lines=None, files=(), customer="c1", **extra):
    body = {
        "client_token": str(uuid.uuid4()),
        "customer_id": str(w.ids[customer]),
        "due_on": None,
        "lines": lines or [line(w)],
        "file_ids": list(files),
        **extra,
    }
    response = await w.eng.post("/api/cutting/orders", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def revise_body(order, **overrides):
    body = {
        "expected_version": order["content_version"],
        "lines": [
            {k: line[k] for k in ("id", "material_id", "thickness_mm", "quantity", "note")}
            for line in order["lines"]
        ],
        "file_ids": [f["id"] for f in order["files"]],
    }
    return body | overrides


async def error(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code, response.text


def test_material_key_ignores_case_punctuation_and_spacing() -> None:
    assert material_key("Inox 304") == material_key("INOX304") == material_key("inox-304.")
    assert material_key("inox304") == "inox304"
    assert material_key("Thép CT3") == "thépct3"


async def test_materials(world) -> None:
    w = world
    clash = await w.mgr.post("/api/cutting/materials", json={"name": "INOX-304."})
    await error(clash, 409, "MATERIAL_EXISTS")
    assert "Inox 304" in clash.json()["error"]["message"]
    await error(
        await w.mgr.post("/api/cutting/materials", json={"name": " - "}), 422, "INVALID_NAME"
    )

    steel = w.materials["Thép CT3"]
    renamed = await w.mgr.patch(f"/api/cutting/materials/{steel}", json={"name": "Thép CT3 dày"})
    assert renamed.json()["name"] == "Thép CT3 dày"
    await error(
        await w.mgr.patch(f"/api/cutting/materials/{steel}", json={"name": "inox 304"}),
        409,
        "MATERIAL_EXISTS",
    )
    # Deleting an unused material removes it for good.
    assert (await w.mgr.delete(f"/api/cutting/materials/{steel}")).status_code == 204
    assert [m["name"] for m in (await w.c1.get("/api/cutting/materials")).json()] == ["Inox 304"]
    everything = await w.c1.get("/api/cutting/materials", params={"include_inactive": True})
    assert len(everything.json()) == 1
    await error(await w.mgr.delete(f"/api/cutting/materials/{steel}"), 404, "NOT_FOUND")

    # One that old lines use is hidden instead, and adding the name again brings it back.
    inox = w.materials["Inox 304"]
    order = await make_order(w)
    assert (await w.mgr.delete(f"/api/cutting/materials/{inox}")).status_code == 204
    assert (await w.c1.get("/api/cutting/materials")).json() == []
    hidden = (await w.c1.get("/api/cutting/materials", params={"include_inactive": True})).json()
    assert [(m["id"], m["is_active"]) for m in hidden] == [(inox, False)]
    detail = (await w.eng.get(f"/api/cutting/orders/{order['id']}")).json()
    assert detail["lines"][0]["material_name"] == "Inox 304"
    renamed_hidden = await w.mgr.patch(f"/api/cutting/materials/{inox}", json={"name": "Inox"})
    await error(renamed_hidden, 404, "NOT_FOUND")
    back = await w.mgr.post("/api/cutting/materials", json={"name": "INOX 304"})
    assert back.status_code == 201
    assert back.json() == {"id": inox, "name": "INOX 304", "is_active": True}
    # Writers cannot edit the catalog.
    await error(await w.eng.post("/api/cutting/materials", json={"name": "x"}), 403, "FORBIDDEN")
    await error(await w.eng.delete(f"/api/cutting/materials/{inox}"), 403, "FORBIDDEN")


async def test_create_assigns_sequential_codes_and_is_idempotent(world) -> None:
    w = world
    first = await make_order(w, due_on="2026-12-20")
    second = await make_order(w)
    assert (first["number"], first["code"], second["code"]) == (1, "PC-0001", "PC-0002")
    assert first["customer"]["name"] == "Cơ khí Minh Phát"
    assert first["created_by"]["name"] == "Lan"
    assert first["lines"][0]["no"] == 1 and first["version"] == 1
    assert (first["due_on"], first["priority"], first["note"]) == ("2026-12-20", 0, None)
    assert first["ordered_on"] == datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()

    token = str(uuid.uuid4())
    body = {
        "client_token": token,
        "customer_id": str(w.ids["c1"]),
        "lines": [line(w)],
        "file_ids": [],
    }
    one = await w.eng.post("/api/cutting/orders", json=body)
    again = await w.eng.post("/api/cutting/orders", json=body)
    assert (one.status_code, again.status_code) == (201, 200)
    assert one.json()["id"] == again.json()["id"]
    listing = await w.eng.get("/api/cutting/orders", params={"page_size": 100})
    assert listing.json()["total"] == 3


async def test_create_validation(world) -> None:
    w = world

    async def post(**overrides):
        body = {
            "client_token": str(uuid.uuid4()),
            "customer_id": str(w.ids["c1"]),
            "lines": [line(w)],
            "file_ids": [],
        } | overrides
        return await w.eng.post("/api/cutting/orders", json=body)

    dup = await post(lines=[line(w), line(w, quantity=5)])
    await error(dup, 422, "DUPLICATE_LINE_SPEC")
    assert "1" in dup.json()["error"]["message"] and "2" in dup.json()["error"]["message"]
    assert (
        await post(lines=[line(w), line(w, note="Hình A"), line(w, note="  hình   a ")])
    ).status_code == 422
    assert (await post(lines=[line(w), line(w, note="Hình A")])).status_code == 201
    await error(await post(customer_id=str(w.ids["gone"])), 422, "CUSTOMER_UNAVAILABLE")
    await error(await post(customer_id=str(uuid.uuid4())), 422, "CUSTOMER_UNAVAILABLE")
    assert (await post(lines=[line(w, thickness=1.2345)])).status_code == 422
    assert (await post(lines=[line(w, thickness=0)])).status_code == 422
    assert (await post(lines=[line(w, quantity=0)])).status_code == 422
    assert (await post(lines=[])).status_code == 422
    assert (await post(due_on="2026-12-20T10:00:00")).status_code == 422
    assert (await post(priority=3)).status_code == 422
    assert (await post(lines=[line(w, thickness=1.5)])).json()["lines"][0]["thickness_mm"] == 1.5

    # Walk-in customers are typed by name; exactly one of id or name.
    walk_in = await post(customer_id=None, customer_name="  Anh   Tư  ", note=" giao  sáng ")
    assert walk_in.status_code == 201, walk_in.text
    assert walk_in.json()["customer"] == {"id": None, "name": "Anh Tư"}
    assert walk_in.json()["note"] == "giao  sáng"
    assert (await post(customer_name="Anh Tư")).status_code == 422
    assert (await post(customer_id=None)).status_code == 422
    await error(await post(customer_id=None, customer_name="   "), 422, "INVALID_CUSTOMER")

    await post(lines=[line(w, "Thép CT3")])
    await w.mgr.delete(f"/api/cutting/materials/{w.materials['Thép CT3']}")
    await error(await post(lines=[line(w, "Thép CT3")]), 422, "MATERIAL_INACTIVE")

    # A file staged by someone else (or never uploaded) cannot be attached.
    theirs = await upload(w.eng)
    other = await w.eng.post("/api/cutting/files", params={"name": "a.dxf"}, content=b"x")
    await error(await post(file_ids=[str(uuid.uuid4())]), 422, "FILE_INVALID")
    async with w.factory() as db:
        staged = await db.get(CuttingFile, uuid.UUID(theirs["id"]))
        staged.uploaded_by_user_id = uuid.uuid4()
        await db.commit()
    await error(await post(file_ids=[theirs["id"]]), 422, "FILE_INVALID")
    assert (await post(file_ids=[other.json()["id"]])).status_code == 201


async def test_claim_is_all_or_nothing_and_idempotent(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3), line(w, "Thép CT3", 1.5)])
    ids = [x["id"] for x in order["lines"]]
    url = f"/api/cutting/orders/{order['id']}/claim"

    one = await w.c1.post(url, json={"line_ids": [ids[0]]})
    assert one.status_code == 200
    assert one.json()["lines"][0]["claimed_by"]["name"] == "Cắt 01"
    assert one.json()["lines"][0]["mine"] is True and one.json()["version"] == 2

    taken = await w.c2.post(url, json={"line_ids": [ids[1], ids[0]]})
    await error(taken, 409, "LINE_TAKEN")
    assert (
        "Việc 1" in taken.json()["error"]["message"]
        and "Cắt 01" in taken.json()["error"]["message"]
    )
    current = (await w.c2.get(f"/api/cutting/orders/{order['id']}")).json()
    assert current["lines"][1]["status"] == "OPEN"  # nothing partially claimed

    again = await w.c1.post(url, json={"line_ids": [ids[0]]})
    assert again.json()["version"] == 2  # no-op, no bump
    everything = await w.c1.post(url, json={"line_ids": ids})
    assert [x["status"] for x in everything.json()["lines"]] == ["CLAIMED"] * 3
    events = (await w.c1.get(f"/api/cutting/orders/{order['id']}/events")).json()
    assert [e["type"] for e in events] == ["claimed", "claimed", "created"]
    assert events[0]["data"] == {"lines": [2, 3]}

    await error(await w.c1.post(url, json={"line_ids": [str(uuid.uuid4())]}), 404, "NOT_FOUND")
    # Cutters cannot create orders; the engineer cannot claim.
    await error(await w.eng.post(url, json={"line_ids": ids}), 403, "FORBIDDEN")


async def test_release_complete_reopen_unassign(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3)])
    oid, (a, b) = order["id"], [x["id"] for x in order["lines"]]
    base = f"/api/cutting/orders/{oid}"
    await w.c1.post(f"{base}/claim", json={"line_ids": [a]})

    await error(await w.c2.post(f"{base}/lines/{a}/release"), 409, "NOT_YOUR_LINE")
    await error(await w.c2.post(f"{base}/lines/{a}/complete"), 409, "NOT_YOUR_LINE")
    await error(await w.c1.post(f"{base}/lines/{b}/complete"), 409, "NOT_YOUR_LINE")
    released = await w.c1.post(f"{base}/lines/{a}/release")
    assert released.json()["lines"][0]["status"] == "OPEN"
    assert (await w.c1.post(f"{base}/lines/{a}/release")).status_code == 200  # already open

    await w.c2.post(f"{base}/claim", json={"line_ids": [a]})
    await error(await w.eng.post(f"{base}/lines/{b}/unassign"), 409, "LINE_NOT_CLAIMED")
    forced = await w.eng.post(f"{base}/lines/{a}/unassign")
    assert forced.json()["lines"][0]["status"] == "OPEN"
    events = (await w.eng.get(f"{base}/events")).json()
    assert events[0]["type"] == "unassigned" and events[0]["data"] == {"previous_holder": "Cắt 02"}
    await error(await w.c1.post(f"{base}/lines/{a}/unassign"), 403, "FORBIDDEN")

    await w.c1.post(f"{base}/claim", json={"line_ids": [a]})
    done = await w.c1.post(f"{base}/lines/{a}/complete")
    assert done.json()["lines"][0]["status"] == "DONE" and done.json()["status"] == "OPEN"
    version = done.json()["version"]
    assert (await w.c1.post(f"{base}/lines/{a}/complete")).json()["version"] == version
    await error(await w.c2.post(f"{base}/claim", json={"line_ids": [a]}), 409, "LINE_DONE")
    await error(await w.c1.post(f"{base}/lines/{a}/release"), 409, "LINE_DONE")
    await error(await w.c2.post(f"{base}/lines/{a}/reopen"), 409, "NOT_YOUR_LINE")
    back = await w.c1.post(f"{base}/lines/{a}/reopen")
    assert back.json()["lines"][0]["status"] == "CLAIMED"
    assert back.json()["lines"][0]["completed_at"] is None


async def test_last_line_completes_order_once_and_reopen_undoes_it(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3)])
    oid, (a, b) = order["id"], [x["id"] for x in order["lines"]]
    base = f"/api/cutting/orders/{oid}"
    await w.c1.post(f"{base}/claim", json={"line_ids": [a, b]})
    await w.c1.post(f"{base}/lines/{a}/complete")
    finished = await w.c1.post(f"{base}/lines/{b}/complete")
    assert finished.json()["status"] == "DONE" and finished.json()["completed_at"]
    assert finished.json()["progress"]["qty_done"] == 6
    await w.c1.post(f"{base}/lines/{b}/complete")  # double tap
    types = [e["type"] for e in (await w.c1.get(f"{base}/events")).json()]
    assert types.count("order_completed") == 1

    await error(
        await w.eng.post(f"{base}/recall", json={"expected_version": 99}), 409, "ORDER_CHANGED"
    )
    await error(
        await w.eng.post(f"{base}/recall", json={"expected_version": finished.json()["version"]}),
        409,
        "ORDER_CLOSED",
    )
    reopened = await w.c1.post(f"{base}/lines/{b}/reopen")
    assert reopened.json()["status"] == "OPEN" and reopened.json()["completed_at"] is None
    types = [e["type"] for e in (await w.c1.get(f"{base}/events")).json()]
    assert types[0] == "order_reopened"
    done_tab = await w.c1.get("/api/cutting/orders", params={"tab": "done"})
    assert done_tab.json()["total"] == 0


async def test_revise_rules(world) -> None:
    w = world
    pdf = await upload(w.eng, "a.pdf")
    order = await make_order(w, lines=[line(w), line(w, thickness=3)], files=[pdf["id"]])
    base = f"/api/cutting/orders/{order['id']}"

    # Nothing changed: same order back, no version bump, no event.
    noop = await w.eng.post(f"{base}/revise", json=revise_body(order, reason="chỉ thử"))
    assert noop.status_code == 200 and noop.json()["version"] == 1
    assert len((await w.eng.get(f"{base}/events")).json()) == 1

    edited = revise_body(order, due_on="2026-12-25", reason="khách sửa")
    edited["lines"][0]["thickness_mm"] = 2.5
    edited["lines"].append(
        {"material_id": w.materials["Thép CT3"], "thickness_mm": 4, "quantity": 1}
    )
    edited["lines"].pop(1)
    result = await w.eng.post(f"{base}/revise", json=edited)
    assert result.status_code == 200, result.text
    out = result.json()
    assert out["version"] == 2 and out["due_on"] == "2026-12-25"
    assert [(x["no"], x["thickness_mm"]) for x in out["lines"]] == [
        (1, 2.5),
        (3, 4.0),
    ]  # no 2 never reused
    event = (await w.eng.get(f"{base}/events")).json()[0]
    assert event["type"] == "revised" and event["data"]["reason"] == "khách sửa"
    assert event["data"]["lines_changed"] == [{"no": 1, "changes": {"thickness_mm": ["2", "2.5"]}}]
    assert (
        event["data"]["lines_added"][0]["no"] == 3 and event["data"]["lines_removed"][0]["no"] == 2
    )

    # due_on omitted keeps it; explicit null clears it.
    kept = await w.eng.post(f"{base}/revise", json=revise_body(out, reason="x"))
    assert kept.json()["version"] == 2 and kept.json()["due_on"] is not None
    cleared = await w.eng.post(f"{base}/revise", json=revise_body(out, due_on=None))
    assert cleared.json()["due_on"] is None and cleared.json()["version"] == 3

    stale = await w.eng.post(f"{base}/revise", json=revise_body(out))
    await error(stale, 409, "ORDER_CHANGED")
    current = cleared.json()

    # A claimed line can be edited and stays with its holder, but not removed.
    # Once anyone has claimed, drawings can still change but the customer cannot.
    await w.c1.post(f"{base}/claim", json={"line_ids": [current["lines"][0]["id"]]})
    current = (await w.eng.get(base)).json()
    body = revise_body(current)
    body["lines"][0]["quantity"] = 9
    edited = await w.eng.post(f"{base}/revise", json=body)
    assert edited.status_code == 200, edited.text
    first = edited.json()["lines"][0]
    assert first["quantity"] == 9 and first["status"] == "CLAIMED"
    assert first["claimed_by"]["name"] == "Cắt 01"
    event = (await w.eng.get(f"{base}/events")).json()[0]
    assert event["data"]["lines_changed"] == [{"no": 1, "changes": {"quantity": [3, 9]}}]
    current = edited.json()
    removed = await w.eng.post(
        f"{base}/revise", json=revise_body(current, lines=revise_body(current)["lines"][1:])
    )
    await error(removed, 409, "LINE_LOCKED")
    assert "Cắt 01" in removed.json()["error"]["message"]
    await error(
        await w.eng.post(f"{base}/revise", json=revise_body(current, customer_id=str(w.ids["c2"]))),
        409,
        "ORDER_IN_PROGRESS",
    )
    no_files = await w.eng.post(f"{base}/revise", json=revise_body(current, file_ids=[]))
    assert no_files.status_code == 200 and no_files.json()["files"] == []
    current = no_files.json()
    open_line = revise_body(current, due_on="2026-12-30")
    open_line["lines"][1]["quantity"] = 8
    assert (await w.eng.post(f"{base}/revise", json=open_line)).status_code == 200

    # Removing every open line would fake a completion: refused, recall instead.
    await w.c1.post(f"{base}/lines/{current['lines'][0]['id']}/complete")
    latest = (await w.eng.get(base)).json()
    done_edit = revise_body(latest)
    done_edit["lines"][0]["quantity"] = 4
    await error(await w.eng.post(f"{base}/revise", json=done_edit), 409, "LINE_LOCKED")
    only_done = revise_body(latest, lines=revise_body(latest)["lines"][:1])
    await error(await w.eng.post(f"{base}/revise", json=only_done), 422, "NO_OPEN_LINE")
    assert (await w.eng.get(base)).json()["status"] == "OPEN"


async def test_claim_from_a_stale_screen_is_refused(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3)])
    base = f"/api/cutting/orders/{order['id']}"
    a, b = [x["id"] for x in order["lines"]]
    seen = order["content_version"]
    due_only = await w.eng.post(f"{base}/revise", json=revise_body(order, due_on="2026-12-30"))
    assert due_only.json()["content_version"] == seen + 1
    body = revise_body(due_only.json())
    body["lines"][0]["quantity"] = 7
    edited = (await w.eng.post(f"{base}/revise", json=body)).json()
    assert edited["content_version"] == seen + 2
    stale = await w.c1.post(f"{base}/claim", json={"line_ids": [a], "content_version": seen})
    await error(stale, 409, "ORDER_CHANGED")
    fresh = {"line_ids": [a], "content_version": edited["content_version"]}
    assert (await w.c1.post(f"{base}/claim", json=fresh)).status_code == 200
    # Another cutter's claim does not make my screen stale.
    other = {"line_ids": [b], "content_version": edited["content_version"]}
    assert (await w.c2.post(f"{base}/claim", json=other)).status_code == 200
    # Nor do claims make the engineer's form stale: it was loaded before both claims.
    later = await w.eng.post(f"{base}/revise", json=revise_body(edited, due_on=None))
    assert later.status_code == 200, later.text


async def test_reopen_only_shortly_after_done(world) -> None:
    w = world
    order = await make_order(w)
    base = f"/api/cutting/orders/{order['id']}"
    a = order["lines"][0]["id"]
    await w.c1.post(f"{base}/claim", json={"line_ids": [a]})
    await w.c1.post(f"{base}/lines/{a}/complete")
    async with w.factory() as db:
        row = await db.get(CuttingLine, uuid.UUID(a))
        row.completed_at = datetime.now(UTC) - timedelta(minutes=16)
        await db.commit()
    await error(await w.c1.post(f"{base}/lines/{a}/reopen"), 409, "REOPEN_EXPIRED")


async def test_search_by_huge_number_is_not_an_error(world) -> None:
    w = world
    await make_order(w)
    for q in ("3000000000", "PC-99999999999"):
        response = await w.c1.get("/api/cutting/orders", params={"q": q})
        assert response.status_code == 200 and response.json()["total"] == 0
    assert (await w.c1.get("/api/cutting/orders", params={"page": 10**9})).status_code == 422


async def test_revise_can_swap_customer_and_files_before_work_starts(world) -> None:
    w = world
    old = await upload(w.eng, "old.dxf")
    order = await make_order(w, files=[old["id"]])
    new = await upload(w.eng, "new.dxf")
    body = revise_body(order, customer_id=str(w.ids["c2"]), file_ids=[new["id"]])
    result = await w.eng.post(f"/api/cutting/orders/{order['id']}/revise", json=body)
    assert result.status_code == 200, result.text
    assert result.json()["customer"]["name"] == "Công ty Hai"
    assert [f["name"] for f in result.json()["files"]] == ["new.dxf"]
    assert (await w.eng.get(f"/api/cutting/files/{old['id']}/content")).status_code == 404


async def test_recall_stop_requests_and_acknowledge(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3), line(w, thickness=4)])
    a, b, c = (x["id"] for x in order["lines"])
    base = f"/api/cutting/orders/{order['id']}"
    await w.c1.post(f"{base}/claim", json={"line_ids": [a, b]})
    await w.c1.post(f"{base}/lines/{b}/complete")
    await w.c2.post(f"{base}/claim", json={"line_ids": [c]})
    assert (await w.c1.get("/api/cutting/stop-requests")).json() == []

    recalled = await w.eng.post(
        f"{base}/recall", json={"expected_version": 5, "reason": "khách hủy"}
    )
    await error(recalled, 409, "ORDER_CHANGED")
    version = (await w.eng.get(base)).json()["version"]
    recalled = await w.eng.post(
        f"{base}/recall", json={"expected_version": version, "reason": "khách hủy"}
    )
    assert (
        recalled.json()["status"] == "RECALLED" and recalled.json()["recalled_by"]["name"] == "Lan"
    )
    assert [x["status"] for x in recalled.json()["lines"]] == ["CLAIMED", "DONE", "CLAIMED"]

    stops = (await w.c1.get("/api/cutting/stop-requests")).json()
    assert (
        len(stops) == 1
        and stops[0]["code"] == "PC-0001"
        and stops[0]["recall_reason"] == "khách hủy"
    )
    assert [x["no"] for x in stops[0]["lines"]] == [1]  # only the line c1 still holds
    await error(await w.eng.get("/api/cutting/stop-requests"), 403, "FORBIDDEN")

    await error(await w.c1.post(f"{base}/claim", json={"line_ids": [a]}), 409, "ORDER_RECALLED")
    await error(await w.c1.post(f"{base}/lines/{a}/complete"), 409, "ORDER_RECALLED")
    await error(await w.c1.post(f"{base}/lines/{b}/reopen"), 409, "ORDER_RECALLED")
    await error(
        await w.eng.post(f"{base}/revise", json=revise_body(recalled.json())), 409, "ORDER_CLOSED"
    )

    assert (await w.c1.post(f"{base}/acknowledge-recall")).status_code == 204
    assert (await w.c1.post(f"{base}/acknowledge-recall")).status_code == 204
    assert (await w.c1.get("/api/cutting/stop-requests")).json() == []
    assert len((await w.c2.get("/api/cutting/stop-requests")).json()) == 1
    ack = [
        e for e in (await w.c1.get(f"{base}/events")).json() if e["type"] == "recall_acknowledged"
    ]
    assert len(ack) == 1

    # Recalled orders are the engineer's list; a cutter only gets the stop banner.
    tab = await w.c1.get("/api/cutting/orders", params={"tab": "recalled"})
    await error(tab, 403, "FORBIDDEN")
    tab = await w.eng.get("/api/cutting/orders", params={"tab": "recalled"})
    assert tab.json()["total"] == 1
    await error(
        await w.c1.post(f"/api/cutting/orders/{(await make_order(w))['id']}/acknowledge-recall"),
        409,
        "ORDER_NOT_RECALLED",
    )


async def test_list_filters_tabs_search_pagination_and_facets(world) -> None:
    w = world
    f = await upload(w.eng, "Giá đỡ-Kệ.dxf")
    o1 = await make_order(
        w,
        lines=[line(w, "Inox 304", 2), line(w, "Thép CT3", 4)],
        files=[f["id"]],
        due_on="2026-12-30",
    )
    o2 = await make_order(w, lines=[line(w, "Inox 304", 4)], customer="c2")
    o3 = await make_order(w, lines=[line(w, "Thép CT3", 2)])
    inox, steel = w.materials["Inox 304"], w.materials["Thép CT3"]

    async def ids(**params):
        data = (await w.c1.get("/api/cutting/orders", params=params)).json()
        return [x["code"] for x in data["items"]], data

    # Open order: due date first, no due date last (by creation).
    assert (await ids())[0] == ["PC-0001", "PC-0002", "PC-0003"]
    # Material and thickness must match the SAME line: Inox 304 is 2 mm on PC-1, 4 mm on PC-2.
    assert (await ids(material_id=inox, thickness=4))[0] == ["PC-0002"]
    assert (await ids(material_id=steel, thickness=4))[0] == ["PC-0001"]
    assert (await ids(material_id=inox, thickness="4.000"))[0] == ["PC-0002"]
    assert (await ids(thickness=2))[0] == ["PC-0001", "PC-0003"]
    # Several values: any of them, still on the same line.
    assert (await ids(material_id=[inox, steel], thickness=4))[0] == ["PC-0001", "PC-0002"]
    assert (await ids(material_id=inox, thickness=[2, 4]))[0] == ["PC-0001", "PC-0002"]
    assert (await ids(material_id=steel, thickness=[2, "4.0"]))[0] == ["PC-0001", "PC-0003"]
    too_many = {"material_id": [inox] * 51}
    assert (await w.c1.get("/api/cutting/orders", params=too_many)).status_code == 422
    assert (await w.c1.get("/api/cutting/orders", params={"thickness": [2, 0]})).status_code == 422
    assert (await ids(customer_id=str(w.ids["c2"])))[0] == ["PC-0002"]
    # Search by code, bare number, customer name and attached file name.
    assert (await ids(q="PC-0003"))[0] == ["PC-0003"]
    assert (await ids(q="pc0002"))[0] == ["PC-0002"]
    assert (await ids(q="2"))[0] == ["PC-0002"]
    assert (await ids(q="hai"))[0] == ["PC-0002"]
    assert (await ids(q="kệ"))[0] == ["PC-0001"]
    assert (await ids(q="100%"))[0] == []
    assert (await w.eng.get("/api/cutting/orders", params={"created_by": "me"})).json()[
        "total"
    ] == 3
    assert (await w.c1.get("/api/cutting/orders", params={"created_by": "me"})).json()["total"] == 0

    # A finished line stops counting for the open-tab filter and the facets.
    base = f"/api/cutting/orders/{o1['id']}"
    first = o1["lines"][0]["id"]
    await w.c1.post(f"{base}/claim", json={"line_ids": [first]})
    codes, data = await ids(tab="mine")
    assert codes == ["PC-0001"] and data["tab_counts"] == {"open": 3, "mine": 1}
    assert (await w.c2.get("/api/cutting/orders", params={"tab": "mine"})).json()["total"] == 0
    await w.c1.post(f"{base}/lines/{first}/complete")
    codes, data = await ids(material_id=inox, thickness=2)
    assert codes == []
    assert data["facets"]["materials"] == [
        {"id": inox, "name": "Inox 304", "count": 1},
        {"id": steel, "name": "Thép CT3", "count": 2},
    ]
    assert data["facets"]["thicknesses"] == [{"value": 4.0, "count": 1}]  # inox only
    _, data = await ids(material_id=steel)
    assert data["facets"]["thicknesses"] == [{"value": 2.0, "count": 1}, {"value": 4.0, "count": 1}]
    _, data = await ids(material_id=[inox, steel])
    assert data["facets"]["thicknesses"] == [{"value": 2.0, "count": 1}, {"value": 4.0, "count": 2}]
    assert len(data["facets"]["materials"]) == 2  # ignores its own filter

    # Pagination never repeats an order and totals are counted before slicing.
    seen = []
    for page in (1, 2):
        data = (await w.c1.get("/api/cutting/orders", params={"page": page, "page_size": 2})).json()
        assert data["total"] == 3 and data["page"] == page
        seen += [x["id"] for x in data["items"]]
    assert sorted(seen) == sorted([o1["id"], o2["id"], o3["id"]]) and len(set(seen)) == 3
    assert (await w.c1.get("/api/cutting/orders", params={"page_size": 101})).status_code == 422


async def test_upload_limits_download_headers_and_visibility(world, monkeypatch) -> None:
    w = world
    monkeypatch.setattr(settings, "cutting_max_file_mb", 1)
    await error(
        await w.eng.post("/api/cutting/files", params={"name": "a.dxf"}, content=b""),
        400,
        "EMPTY_FILE",
    )
    await error(
        await w.eng.post(
            "/api/cutting/files", params={"name": "big.dxf"}, content=b"x" * (1024 * 1024 + 1)
        ),
        413,
        "FILE_TOO_LARGE",
    )
    import pathlib

    leftovers = [p for p in pathlib.Path(settings.cutting_files_dir).rglob("*") if p.is_file()]
    assert leftovers == []
    await error(
        await w.c1.post("/api/cutting/files", params={"name": "a.dxf"}, content=b"x"),
        403,
        "FORBIDDEN",
    )

    sneaky = await upload(w.eng, "../../etc/pa\x00ss\\wd Bản vẽ.DXF", b"hello")
    assert sneaky["name"] == "....etcpasswd Bản vẽ.DXF" and sneaky["kind"] == "dxf"
    assert sneaky["size_bytes"] == 5
    import hashlib

    assert sneaky["sha256"] == hashlib.sha256(b"hello").hexdigest()
    async with w.factory() as db:
        row = await db.get(CuttingFile, uuid.UUID(sneaky["id"]))
        assert ".." not in row.storage_key and "passwd" not in row.storage_key

    # Staged: only the uploader may fetch it.
    mine = await w.eng.get(f"/api/cutting/files/{sneaky['id']}/content")
    assert mine.status_code == 200 and mine.content == b"hello"
    assert mine.headers["content-type"] == "application/octet-stream"
    assert mine.headers["x-content-type-options"] == "nosniff"
    disposition = mine.headers["content-disposition"]
    assert disposition.startswith("attachment;") and "filename*=UTF-8''" in disposition
    assert "B%E1%BA%A3n%20v%E1%BA%BD.DXF" in disposition
    await error(await w.c1.get(f"/api/cutting/files/{sneaky['id']}/content"), 404, "NOT_FOUND")

    order = await make_order(w, files=[sneaky["id"]])
    assert (await w.c1.get(f"/api/cutting/files/{sneaky['id']}/content")).content == b"hello"
    await w.eng.post(
        f"/api/cutting/orders/{order['id']}/recall", json={"expected_version": order["version"]}
    )
    await error(await w.c1.get(f"/api/cutting/files/{sneaky['id']}/content"), 404, "NOT_FOUND")
    assert (await w.eng.get(f"/api/cutting/files/{sneaky['id']}/content")).status_code == 200


async def test_stale_staged_files_are_dropped_on_next_upload(world) -> None:
    w = world
    old = await upload(w.eng, "old.dxf")
    fresh = await upload(w.eng, "fresh.dxf")
    async with w.factory() as db:
        row = await db.get(CuttingFile, uuid.UUID(old["id"]))
        row.created_at = datetime.now(UTC) - timedelta(hours=25)
        await db.commit()
    await upload(w.eng, "third.dxf")
    assert (await w.eng.get(f"/api/cutting/files/{old['id']}/content")).status_code == 404
    assert (await w.eng.get(f"/api/cutting/files/{fresh['id']}/content")).status_code == 200


async def test_cutting_only_accounts_cannot_reach_other_apis(world) -> None:
    w = world
    for client in (w.c1, w.eng):
        assert (await client.get("/api/customers")).status_code == 403
        assert (await client.get("/api/activity/delivery-logs")).status_code in (403, 404)
    me = (await w.c1.get("/api/auth/me")).json()
    assert set(me["role"]["permissions"]) == {CUTTING_READ, CUTTING_WORK}
    await error(await w.c1.get("/api/cutting/customers"), 403, "FORBIDDEN")
    customers = await w.eng.get("/api/cutting/customers")
    assert [c["name"] for c in customers.json()] == ["Công ty Hai", "Cơ khí Minh Phát"]
    assert all(set(c) == {"id", "name"} for c in customers.json())
    order = await make_order(w)
    base = f"/api/cutting/orders/{order['id']}"
    for path, body in (("revise", {}), ("recall", {"expected_version": 1})):
        await error(await w.c1.post(f"{base}/{path}", json=body), 403, "FORBIDDEN")
    await error(
        await w.c1.post("/api/cutting/orders", json={"client_token": str(uuid.uuid4())}),
        403,
        "FORBIDDEN",
    )


async def test_holder_is_told_about_edits_until_acknowledged(world) -> None:
    w = world
    order = await make_order(w, lines=[line(w), line(w, thickness=3)])
    base = f"/api/cutting/orders/{order['id']}"
    a, b = [x["id"] for x in order["lines"]]
    await w.c1.post(f"{base}/claim", json={"line_ids": [a, b]})
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []  # claiming is not an edit

    body = revise_body((await w.eng.get(base)).json())
    body["lines"][0]["quantity"] = 7
    edited = (await w.eng.post(f"{base}/revise", json=body)).json()
    notices = (await w.c1.get("/api/cutting/change-notices")).json()
    assert [n["code"] for n in notices] == [order["code"]]
    assert len(notices[0]["events"]) == 1  # two held lines, one edit
    held = [(x["no"], x["thickness_mm"], x["quantity"]) for x in notices[0]["lines"]]
    assert sorted(held) == [(1, 2.0, 7), (2, 3.0, 3)]
    assert notices[0]["events"][0]["data"]["lines_changed"] == [
        {"no": 1, "changes": {"quantity": [3, 7]}}
    ]
    assert (await w.c2.get("/api/cutting/change-notices")).json() == []

    assert (await w.c1.post(f"{base}/acknowledge-changes")).status_code == 204
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []

    again = (
        await w.eng.post(f"{base}/revise", json=revise_body(edited, due_on="2026-12-30"))
    ).json()
    assert len((await w.c1.get("/api/cutting/change-notices")).json()) == 1
    # Handing both lines back drops the notice; a later claim starts clean.
    for line_id in (a, b):
        await w.c1.post(f"{base}/lines/{line_id}/release")
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []
    claim = {"line_ids": [a], "content_version": again["content_version"]}
    assert (await w.c1.post(f"{base}/claim", json=claim)).status_code == 200
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []


async def test_review_fixes_stale_done_ack_until_and_files_kept(world) -> None:
    w = world
    drawing = await upload(w.eng, "keep.dxf")
    order = await make_order(
        w, lines=[line(w, quantity=10), line(w, thickness=3)], files=[drawing["id"]]
    )
    base = f"/api/cutting/orders/{order['id']}"
    a = order["lines"][0]["id"]
    await w.c1.post(f"{base}/claim", json={"line_ids": [a]})
    seen = (await w.c1.get(base)).json()

    # E1: the cutter is shown it; E2 lands before they tap "Đã biết".
    body = revise_body(seen)
    body["lines"][0]["quantity"] = 20
    body.pop("file_ids")  # left out = drawings unchanged
    e1 = (await w.eng.post(f"{base}/revise", json=body)).json()
    assert [f["name"] for f in e1["files"]] == ["keep.dxf"]
    shown = (await w.c1.get("/api/cutting/change-notices")).json()[0]["events"]
    body = revise_body(e1)
    body["lines"][0]["quantity"] = 25
    e2 = (await w.eng.post(f"{base}/revise", json=body)).json()
    ack = await w.c1.post(f"{base}/acknowledge-changes", json={"until": shown[-1]["created_at"]})
    assert ack.status_code == 204
    left = (await w.c1.get("/api/cutting/change-notices")).json()
    assert [e["data"]["lines_changed"][0]["changes"]["quantity"] for e in left[0]["events"]] == [
        [20, 25]
    ]

    # Xong from a screen showing the old spec is refused; from the current one it sticks.
    stale = await w.c1.post(
        f"{base}/lines/{a}/complete", json={"content_version": seen["content_version"]}
    )
    await error(stale, 409, "ORDER_CHANGED")
    fresh = await w.c1.post(
        f"{base}/lines/{a}/complete", json={"content_version": e2["content_version"]}
    )
    assert fresh.status_code == 200 and fresh.json()["lines"][0]["status"] == "DONE"


async def test_missing_drawing_alerts_and_staged_quota(world, monkeypatch) -> None:
    w = world
    import pathlib

    from app.services import cutting_service

    drawing = await upload(w.eng, "gone.dxf")
    await make_order(w, files=[drawing["id"]])
    for path in pathlib.Path(settings.cutting_files_dir).rglob("*"):
        if path.is_file():
            path.unlink()
    missing = await w.eng.get(f"/api/cutting/files/{drawing['id']}/content")
    await error(missing, 500, "CUTTING_FILE_MISSING")

    monkeypatch.setattr(cutting_service, "STAGED_QUOTA_BYTES", 20)
    await upload(w.eng, "a.dxf", body=b"x" * 15)
    over = await w.eng.post("/api/cutting/files", params={"name": "b.dxf"}, content=b"x" * 10)
    await error(over, 413, "FILE_TOO_LARGE")
    await upload(w.eng, "c.dxf", body=b"x" * 5)
    full = await w.eng.post("/api/cutting/files", params={"name": "d.dxf"}, content=b"x")
    await error(full, 413, "STAGED_QUOTA")

    long_key = await w.mgr.post("/api/cutting/materials", json={"name": "ß" * 60})
    await error(long_key, 422, "INVALID_NAME")


async def test_engineer_assigns_marks_done_and_reopens(world) -> None:
    w = world
    async with w.factory() as db:
        admin_role = await db.scalar(select(Role).where(Role.code == "ADMIN"))
        cutter_role = await db.scalar(select(Role).where(Role.code == "CUTTER1"))
        boss = User(email="boss@zbridge.vn", password_hash="x", role_id=admin_role.id)
        gone = User(email="gone@zbridge.vn", password_hash="x", role_id=cutter_role.id)
        gone.is_active = False
        db.add_all([boss, gone])
        await db.commit()
        boss_id, gone_id = str(boss.id), str(gone.id)

    # Only active accounts whose role is given cutting:work; admins hold everything, left out.
    workers = (await w.eng.get("/api/cutting/workers")).json()
    assert [(x["name"], x["holding"]) for x in workers] == [("Cắt 01", 0), ("Cắt 02", 0)]
    await error(await w.c1.get("/api/cutting/workers"), 403, "FORBIDDEN")
    c1_id = workers[0]["id"]

    order = await make_order(w, lines=[line(w), line(w, thickness=3), line(w, thickness=4)])
    base = f"/api/cutting/orders/{order['id']}"
    a, b, c = [x["id"] for x in order["lines"]]

    assigned = await w.eng.post(f"{base}/lines/{a}/assign", json={"user_id": c1_id})
    assert assigned.status_code == 200, assigned.text
    first = assigned.json()["lines"][0]
    assert (first["status"], first["claimed_by"]["name"]) == ("CLAIMED", "Cắt 01")
    again = await w.eng.post(f"{base}/lines/{a}/assign", json={"user_id": workers[1]["id"]})
    await error(again, 409, "LINE_TAKEN")
    for bad in (boss_id, gone_id, str(uuid.uuid4())):
        refused = await w.eng.post(f"{base}/lines/{b}/assign", json={"user_id": bad})
        await error(refused, 422, "WORKER_INVALID")
    await error(
        await w.c1.post(f"{base}/lines/{b}/assign", json={"user_id": c1_id}), 403, "FORBIDDEN"
    )
    assert (await w.eng.get("/api/cutting/workers")).json()[0]["holding"] == 1

    # The cutter is told about the hand-over until "Đã biết"; a later edit is a fresh notice.
    notices = (await w.c1.get("/api/cutting/change-notices")).json()
    assert [e["type"] for e in notices[0]["events"]] == ["assigned"]
    assert notices[0]["events"][0]["data"] == {"to": "Cắt 01"}
    until = notices[0]["events"][-1]["created_at"]
    await w.c1.post(f"{base}/acknowledge-changes", json={"until": until})
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []
    current = (await w.eng.get(base)).json()
    await w.eng.post(f"{base}/revise", json=revise_body(current, note="đổi"))
    notices = (await w.c1.get("/api/cutting/change-notices")).json()
    assert [e["type"] for e in notices[0]["events"]] == ["revised"]
    assert (await w.c2.get("/api/cutting/change-notices")).json() == []

    # Only the cutter presses Xong: an engineer has no way to mark a việc done.
    no_route = await w.eng.post(f"{base}/lines/{a}/mark-done")
    assert no_route.status_code in (404, 405)
    await w.c1.post(f"{base}/lines/{a}/complete")
    await w.c1.post(f"{base}/claim", json={"line_ids": [b, c]})
    await w.c1.post(f"{base}/lines/{b}/complete")
    closed = (await w.c1.post(f"{base}/lines/{c}/complete")).json()
    assert closed["status"] == "DONE" and closed["lines"][2]["completed_by"]["name"] == "Cắt 01"

    # Marking one undone reopens the order and hands the việc back to its cutter.
    reopened = (await w.eng.post(f"{base}/lines/{b}/mark-open")).json()
    assert reopened["status"] == "OPEN" and reopened["lines"][1]["status"] == "CLAIMED"
    back = (await w.eng.post(f"{base}/lines/{a}/mark-open")).json()["lines"][0]
    assert (back["status"], back["claimed_by"]["name"], back["completed_by"]) == (
        "CLAIMED",
        "Cắt 01",
        None,
    )
    types = [e["type"] for e in (await w.eng.get(f"{base}/events")).json()]
    assert types[:4] == ["marked_open", "order_reopened", "marked_open", "order_completed"]

    # The holder is told the việc are back; the edit made before they were done is no longer news.
    notices = (await w.c1.get("/api/cutting/change-notices")).json()
    assert [e["type"] for e in notices[0]["events"]] == ["marked_open", "marked_open"]
    until = notices[0]["events"][-1]["created_at"]
    await w.c1.post(f"{base}/acknowledge-changes", json={"until": until})
    assert (await w.c1.get("/api/cutting/change-notices")).json() == []

    # A done line whose holder's account is gone goes back to OPEN, not to a CLAIMED nobody holds.
    async with w.factory() as db:
        held = await db.get(CuttingLine, uuid.UUID(c))
        held.claimed_by_user_id = None
        await db.commit()
    orphan = (await w.eng.post(f"{base}/lines/{c}/mark-open")).json()["lines"][2]
    assert (orphan["status"], orphan["claimed_by"]) == ("OPEN", None)

    latest = (await w.eng.get(base)).json()
    await w.eng.post(f"{base}/recall", json={"expected_version": latest["version"]})
    await error(await w.eng.post(f"{base}/lines/{a}/mark-open"), 409, "ORDER_RECALLED")
    refused = await w.eng.post(f"{base}/lines/{b}/assign", json={"user_id": c1_id})
    await error(refused, 409, "ORDER_RECALLED")


async def test_order_day_priority_note_walk_in_and_filters(world) -> None:
    w = world
    o1 = await make_order(w, ordered_on="2026-12-01", due_on="2026-12-25")
    o2 = await make_order(w, ordered_on="2026-12-10", priority=2, customer="c2")
    o3 = await make_order(w, ordered_on="2026-12-15", priority=1, due_on="2026-12-20")

    async def codes(**params):
        listing = await w.eng.get("/api/cutting/orders", params=params)
        assert listing.status_code == 200, listing.text
        return [item["code"] for item in listing.json()["items"]]

    # Gấp first, then ưu tiên, then by due day.
    assert await codes() == [o2["code"], o3["code"], o1["code"]]
    assert await codes(ordered_from="2026-12-05") == [o2["code"], o3["code"]]
    assert await codes(ordered_to="2026-12-10") == [o2["code"], o1["code"]]
    assert await codes(ordered_from="2026-12-11", ordered_to="2026-12-15") == [o3["code"]]
    assert (await w.eng.get("/api/cutting/orders", params={"ordered_from": "x"})).status_code == 422

    base = f"/api/cutting/orders/{o1['id']}"
    body = revise_body(o1, ordered_on="2026-12-02", priority=1, note="  khách lấy trước ")
    edited = (await w.eng.post(f"{base}/revise", json=body)).json()
    assert (edited["ordered_on"], edited["priority"], edited["note"]) == (
        "2026-12-02",
        1,
        "khách lấy trước",
    )
    data = (await w.eng.get(f"{base}/events")).json()[0]["data"]
    assert data["ordered_on"] == ["2026-12-01", "2026-12-02"]
    assert data["priority"] == [0, 1] and data["note"] == [None, "khách lấy trước"]
    # Omitted fields are kept.
    same = await w.eng.post(f"{base}/revise", json=revise_body(edited))
    assert same.json()["content_version"] == edited["content_version"]

    # Switch to a walk-in and back while nobody holds a line; not once someone does.
    walk_in = await w.eng.post(f"{base}/revise", json=revise_body(edited, customer_name="Chú Ba"))
    assert walk_in.json()["customer"] == {"id": None, "name": "Chú Ba"}
    unchanged = await w.eng.post(
        f"{base}/revise", json=revise_body(walk_in.json(), customer_name=" Chú  Ba ")
    )
    assert unchanged.json()["content_version"] == walk_in.json()["content_version"]
    await w.c1.post(f"{base}/claim", json={"line_ids": [edited["lines"][0]["id"]]})
    current = (await w.eng.get(base)).json()
    await error(
        await w.eng.post(f"{base}/revise", json=revise_body(current, customer_name="Cô Tư")),
        409,
        "ORDER_IN_PROGRESS",
    )
    linked = revise_body(current, customer_id=str(w.ids["c1"]), customer_name="x")
    assert (await w.eng.post(f"{base}/revise", json=linked)).status_code == 422


async def test_an_unsure_drawing_is_read_by_the_ai_worker_and_polled(world, monkeypatch) -> None:
    from unittest.mock import AsyncMock, MagicMock

    from app.models import ModelCallLog
    from app.services import cutting_ai
    from app.services.mention_classifier import StructuredCompletion

    w = world
    sent = MagicMock()
    monkeypatch.setattr(cutting_ai.celery_app, "send_task", sent)
    image = "data:image/png;base64,iVBORw0KGgo="
    texts = [
        {"id": "t1", "text": "THÉP TẤM 10MM", "x": 40, "y": 20},
        {"id": "t2", "text": "Chi tiết 1\nSL: 04", "x": 60, "y": 300},
    ]
    body = {"file_name": "ban-ve.dwg", "image": image, "texts": texts}
    # Only engineers (cutting:write) ask; the picture must be an image data URL.
    await error(await w.c1.post("/api/cutting/drawing-readings", json=body), 403, "FORBIDDEN")
    bad = await w.eng.post("/api/cutting/drawing-readings", json=body | {"image": "javascript:x"})
    assert bad.status_code == 422

    started = await w.eng.post("/api/cutting/drawing-readings", json=body)
    assert started.status_code == 202, started.text
    reading_id = started.json()["id"]
    assert sent.call_args.args == (cutting_ai.READ_TASK,)
    assert sent.call_args.kwargs["args"] == [reading_id, image]
    path = f"/api/cutting/drawing-readings/{reading_id}"
    assert (await w.eng.get(path)).json() == {"status": "PROCESSING", "parts": []}
    async with w.factory() as db:
        log = await db.get(ModelCallLog, uuid.UUID(reading_id))
        # The log keeps the texts, not the picture.
        assert log.request_payload == {"file": "ban-ve.dwg", "texts": texts}

    part = {
        "quantity_text": "t2",
        "spec_texts": ["t1"],
        "thickness_mm": 10,
        "quantity": 4,
    }
    model = AsyncMock(
        return_value=StructuredCompletion(
            parsed=cutting_ai._Reading(parts=[part]),
            input_tokens=3000,
            output_tokens=200,
            latency_ms=5400,
        )
    )
    monkeypatch.setattr(cutting_ai, "complete_structured", model)
    async with w.factory() as db:
        await cutting_ai.read_drawing(db, uuid.UUID(reading_id), image)
        await cutting_ai.read_drawing(db, uuid.UUID(reading_id), image)  # a duplicate is a no-op
    assert model.await_count == 1
    assert model.await_args.kwargs["images"] == (image,)
    assert model.await_args.kwargs["timeout"] == cutting_ai.READ_TIMEOUT_SECONDS
    done = (await w.eng.get(path)).json()
    assert done == {"status": "SUCCEEDED", "parts": [part | {"thickness_mm": 10.0}]}

    # A model error ends the reading; the form then keeps its own result.
    second = (await w.eng.post("/api/cutting/drawing-readings", json=body)).json()["id"]
    monkeypatch.setattr(cutting_ai, "complete_structured", AsyncMock(side_effect=TimeoutError()))
    async with w.factory() as db:
        await cutting_ai.read_drawing(db, uuid.UUID(second), image)
    failed = await w.eng.get(f"/api/cutting/drawing-readings/{second}")
    assert failed.json()["status"] == "FAILED"
    await error(await w.eng.get(f"/api/cutting/drawing-readings/{uuid.uuid4()}"), 404, "NOT_FOUND")


def test_the_drawing_reading_is_routed_to_the_ai_worker() -> None:
    # Misrouted, it would run on celery-worker (no model key) and quietly fail.
    from app.celery_app import celery_app
    from app.services.cutting_ai import READ_TASK

    assert celery_app.amqp.router.route({}, READ_TASK)["queue"].name == "ai"
