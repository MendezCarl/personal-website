"""Explicit operator commands; application startup never migrates the database."""

import argparse
import os
from pathlib import Path

from app.storage.backup import copy_database
from app.storage.database import configured_path, migrate


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate")
    backup = commands.add_parser("backup")
    backup.add_argument("destination", type=Path)
    restore = commands.add_parser("restore")
    restore.add_argument("source", type=Path)
    restore.add_argument("destination", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    if args.command == "migrate":
        migrate(configured_path())
    elif args.command == "backup":
        copy_database(configured_path(), args.destination)
    else:
        copy_database(args.source, args.destination)


if __name__ == "__main__":
    main()
