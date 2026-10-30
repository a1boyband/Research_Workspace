"""Read-only iWenCai smoke test. Never prints or stores the Cookie."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUERIES = {
    "涨停": "今日涨停 非ST 非北交所",
    "跌停": "今日跌停 非ST 非北交所",
    "炸板候选": "今日曾涨停 非ST 非北交所",
    "连板": "今日涨停 连续涨停天数大于等于2 非ST 非北交所",
    "历史验证": "2026年1月5日涨停 非ST 非北交所",
}


def read_cookie() -> str:
    value = os.environ.get("IWENCAI_COOKIE", "").strip()
    if not value:
        path = ROOT / ".env"
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.startswith("IWENCAI_COOKIE="):
                    value = line.partition("=")[2].strip().strip('"\'')
                    break
    if not value:
        raise RuntimeError("IWENCAI_COOKIE 未配置；测试未向问财发送请求")
    return value


def main() -> None:
    import pywencai

    cookie = read_cookie()
    for name, query in QUERIES.items():
        try:
            result = pywencai.get(query=query, cookie=cookie, loop=True, retry=1, sleep=0.3, no_detail=True)
            if result is None or not hasattr(result, "columns"):
                print(f"{name}: 无股票表返回")
            else:
                print(f"{name}: {len(result)} 行；字段：{', '.join(map(str, result.columns[:12]))}")
        except Exception as exc:
            print(f"{name}: 查询失败（{type(exc).__name__}）")


if __name__ == "__main__":
    main()
