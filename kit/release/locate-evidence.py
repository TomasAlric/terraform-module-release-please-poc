"""Read the selected attempt before the authorizer knows its synthetic commit."""
import json
import sys

from verify import GitHub, observations

if __name__ == "__main__":
    payload = json.load(sys.stdin)
    request, evidence = observations(payload, GitHub(payload["installation"]))
    print(json.dumps({"request": request, "tested": request["tested"], **evidence}, ensure_ascii=False))
