#!/usr/bin/env python3
"""The calls of rehearse-recovery.sh against its local server and ERP stub: rehearse_client.py <step>.

Addresses and throwaway secrets come from the environment; what one step learns for a later one is kept in
$REHEARSAL_STATE. Only for that script: it signs in as the admin and makes sales.
"""
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

API = os.environ["REHEARSAL_API"] + "/api/v1"
STUB = os.environ["REHEARSAL_STUB"]
STATE = os.environ["REHEARSAL_STATE"]
PRICE = 100000
CODE = "RHL"
FG = "RH-RECOVERY"


def load():
    try:
        with open(STATE, encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        return {}


def save(state):
    with open(STATE, "w", encoding="utf-8") as handle:
        json.dump(state, handle)


def call(method, url, body=None, headers=None):
    request = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=60) as answer:
            return json.load(answer)
    except urllib.error.HTTPError as error:
        sys.exit(f"{method} {url.split('?')[0]}: HTTP {error.code} {error.read().decode()[:300]}")


class Server:
    def __init__(self, state):
        login = call("POST", API + "/auth/login",
                     {"email": os.environ["SEED_ADMIN_EMAIL"], "password": os.environ["SEED_ADMIN_PASSWORD"]})
        token = login.get("access") or login["data"]["access"]
        self.headers = {"Authorization": "Bearer " + token}
        if "outlet" in state:
            self.headers["X-Outlet-Id"] = state["outlet"]

    def __call__(self, method, path, body=None):
        return call(method, API + path, body, self.headers)

    def relay(self):
        return call("POST", API + "/internal/erp/relay", None,
                    {"X-Scheduler-Secret": os.environ["ERP_SCHEDULER_TOKEN"]})["data"]


def stub(method, path, body=None):
    return call(method, STUB + path, body, {"Authorization": "Bearer " + os.environ["ERP_API_KEY"]})


def check(name, good, detail=""):
    if not good:
        sys.exit(f"FAIL: {name} {detail}")
    print(f"PASS: {name}")


def drain(server):
    for _ in range(6):
        if not server.relay().get("claimed"):
            return


def sale(state):
    item = {"productId": state["product"], "productName": "Rehearsal 50ml", "variantSize": state["size"],
            "price": PRICE, "quantity": 1, "subtotal": PRICE, "isBundle": False}
    return {"type": "order", "idempotencyKey": "rehearsal-" + uuid.uuid4().hex,
            "payload": {"orderUuid": str(uuid.uuid4()), "paymentMethod": "cash", "amountPaid": PRICE,
                        "shiftId": state["shift"], "items": [item]}}


def send(server, item):
    result = server("POST", "/sync/batch", {"items": [item]})["data"]["results"][0]
    return result["status"], result.get("orderId"), result.get("error", "")


def sell(server, state, tag):
    item = sale(state)
    status, order, error = send(server, item)
    check(f"sale {tag} is accepted", status == "ok", error)
    number = server("GET", "/orders/" + order)["data"]["orderNumber"]
    state[tag] = {"item": item, "order": order, "number": number}
    print(f"     sale {tag} is {number}")


def register(server, state, tag):
    state[tag] = {"id": str(uuid.uuid4())}
    state[tag]["code"] = server("POST", "/pos/devices/register", {"deviceId": state[tag]["id"]})["data"]["code"]
    print(f"     {tag} got receipt code {state[tag]['code']}")


def outbox(server, order):
    rows = [r for r in server("GET", "/admin/erp/outbox?limit=200&kind=sale")["data"] if r["refId"] == order]
    check("there is exactly one ERP document for the sale", len(rows) == 1, str(len(rows)))
    return rows[0]


def before(state):
    """A shop with one outlet, one product from the ERP, an open shift, one tablet and sale s1, not yet sent on."""
    server = Server(state)
    state["outlet"] = server("POST", "/outlets", {"name": "Rehearsal Outlet", "code": CODE, "isActive": True})["data"]["id"]
    server = Server(state)
    stamp = "2026-01-01T00:00:00Z"
    stub("POST", "/_stub/fg", {"slug": "rh-recovery", "code": FG, "name": "Rehearsal Recovery 50ml",
                               "category": "Rehearsal", "description": None, "gender": "UNISEX", "is_others": False,
                               "size": 50, "status": "ACTIVE", "unit": "PCS", "created_at": stamp,
                               "updated_at": stamp, "deleted_at": None})
    stub("POST", "/_stub/outlet", {"slug": "rehearsal-rhl", "code": CODE, "name": "Rehearsal Outlet", "type": "RETAIL",
                                   "address": None, "phone": None, "latitude": None, "longitude": None,
                                   "created_at": stamp, "updated_at": stamp, "deleted_at": None})
    server("GET", "/outlets")
    call("POST", API + "/internal/erp/catalog-pull?mode=full", None,
         {"X-Scheduler-Secret": os.environ["ERP_SCHEDULER_TOKEN"]})
    product, variant = next((p, v) for p in server("GET", "/products?outletId=all&limit=200")["data"]
                            for v in p["variants"] if v.get("sku") == FG)
    state["product"], state["size"] = product["id"], variant["size"]
    server("PUT", "/products/" + product["id"], {
        "name": product["name"], "brand": product.get("brand", ""), "categoryId": product.get("categoryId", ""),
        "description": product.get("description", ""), "sellable": True, "isActive": True,
        "variants": [{"id": variant["id"], "size": variant["size"], "price": PRICE, "stock": 0, "sku": FG,
                      "barcode": variant.get("barcode", "")}]})
    server("PUT", f"/products/{product['id']}/outlet-config",
           {"items": [{"outletId": state["outlet"], "variantSize": variant["size"], "available": True}]})
    state["shift"] = server("POST", "/shifts", {"startingCash": 0})["data"]["id"]
    register(server, state, "tablet1")
    drain(server)
    sell(server, state, "s1")
    check("the document of s1 waits for the ERP", outbox(server, state["s1"]["order"])["status"] == "pending")


def after_backup(state):
    """What happens after the backup, and is lost with the database: s1 reaches the ERP, s2, a second tablet."""
    server = Server(state)
    drain(server)
    sell(server, state, "s2")
    drain(server)
    register(server, state, "tablet2")
    state["s3"] = sale(state)  # sold on a tablet that has no network: not sent yet
    state["versions"] = server("GET", "/sync/version")["data"]
    state["documents"] = len(stub("GET", "/_stub/documents")["data"])
    in_erp = {d["document_id"] for d in stub("GET", "/_stub/documents")["data"]}
    rows = [outbox(server, state[t]["order"]) for t in ("s1", "s2")]
    check("s1 and s2 are delivered to the ERP",
          all(r["status"] == "delivered" and r["documentId"] in in_erp for r in rows),
          str([r["status"] for r in rows]))


def restored(state):
    """The restored database, served with the ERP relay off."""
    server = Server(state)
    status, order, error = send(server, state["s3"])
    check("the waiting sale s3 is accepted", status == "ok", error)
    number = server("GET", "/orders/" + order)["data"]["orderNumber"]
    check(f"its order number {number} is above that of the lost sale s2 ({state['s2']['number']})",
          int(number.split("-")[1]) > int(state["s2"]["number"].split("-")[1]))
    status, order, error = send(server, state["s1"]["item"])
    check("sale s1 sent again gives the same order", (status, order) == ("duplicate", state["s1"]["order"]), status)
    register(server, state, "tablet3")
    codes = {state["tablet1"]["code"], state["tablet2"]["code"]}
    check("a new tablet gets a receipt code that no tablet has", state["tablet3"]["code"] not in codes)
    versions = server("GET", "/sync/version")["data"]
    for key in ("version", "stockSeq"):
        check(f"the {key} counter is higher than before the loss", int(versions[key]) > int(state["versions"][key]),
              f"{versions[key]} {state['versions'][key]}")
    check("the relay is off", server.relay().get("disabled") is True)
    check("nothing new reached the ERP", len(stub("GET", "/_stub/documents")["data"]) == state["documents"])


def relay_on(state):
    server = Server(state)
    drain(server)
    status = outbox(server, state["s1"]["order"])["status"]
    check("the document of s1 is answered as already received", status == "replayed", status)
    documents = stub("GET", "/_stub/documents")["data"]
    check("only the document of s3 is new in the ERP, none for s1 again", len(documents) == state["documents"] + 1,
          f"{state['documents']} before, {len(documents)} now")
    in_pos = {r["documentId"] for r in server("GET", "/admin/erp/outbox?limit=200")["data"]}
    lost = [d["document_id"] for d in documents if d["document_id"] not in in_pos]
    check("exactly one document is in the ERP and not in the POS (that of s2)", len(lost) == 1, str(len(lost)))
    print(f"     in the ERP, not in the POS: document {lost[0]}, sale {state['s2']['number']}")


if __name__ == "__main__":
    state = load()
    {"before": before, "after-backup": after_backup, "restored": restored, "relay-on": relay_on}[sys.argv[1]](state)
    save(state)
