import logging
import re
from collections.abc import Mapping


class AccessPathFilter(logging.Filter):
    def filter(self, record):
        if isinstance(record.args, Mapping) and isinstance(record.args.get("path"), str):
            path = record.args["path"].partition("?")[0]
            path = re.sub(r"(?<=/)[A-Za-z0-9_-]{43}(?=/|$)", "[redacted]", path)
            record.args = {**record.args, "path": path}
        return True
