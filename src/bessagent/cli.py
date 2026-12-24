"""Command line: download prices, run one tool, or ask the agent a question."""
from __future__ import annotations

import argparse
import json
from datetime import date

from . import data, tools

MODEL = "claude-opus-5-6"


def ask(question: str) -> str:
    """Let Claude choose and call the tools until it can answer. Needs an Anthropic API key."""
    import anthropic

    client = anthropic.Anthropic()
    runner = client.beta.messages.tool_runner(
        model=MODEL, max_tokens=16000, max_iterations=15, system=tools.INSTRUCTIONS,
        output_config={"effort": "medium"},
        betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        tools=[anthropic.beta_tool(_as_json(f)) for f in tools.ALL],
        messages=[{"role": "user", "content": question}],
    )
    message = None
    for message in runner:
        for block in message.content:
            if block.type == "tool_use":
                print(f"  > {block.name} {json.dumps(block.input)}")
    if message is None or message.stop_reason != "end_turn":
        raise RuntimeError(f"no complete answer: {message and message.stop_reason}")
    return "".join(b.text for b in message.content if b.type == "text")


def _as_json(f):
    from functools import wraps

    @wraps(f)
    def call(*args, **kwargs) -> str:
        return json.dumps(f(*args, **kwargs))

    return call


def main() -> None:
    parser = argparse.ArgumentParser(prog="bess-agent")
    sub = parser.add_subparsers(dest="command", required=True)
    d = sub.add_parser("download", help="fetch ERCOT prices")
    d.add_argument("years", nargs="*", type=int, help="default: this year and the two before")
    a = sub.add_parser("ask", help="ask the agent (needs an Anthropic API key)")
    a.add_argument("question")
    r = sub.add_parser("run", help="call one tool without any AI")
    r.add_argument("tool", choices=[f.__name__ for f in tools.ALL])
    r.add_argument("arguments", nargs="?", default="{}", help='JSON, e.g. \'{"hub": "HB_WEST"}\'')
    args = parser.parse_args()
    if args.command == "download":
        this_year = date.today().year
        data.download(args.years or [this_year - 2, this_year - 1, this_year])
    elif args.command == "ask":
        print(ask(args.question))
    else:
        tool = {f.__name__: f for f in tools.ALL}[args.tool]
        print(json.dumps(tool(**json.loads(args.arguments)), indent=2))


if __name__ == "__main__":
    main()
