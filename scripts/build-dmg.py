#!/usr/bin/env python3
"""Build a styled DMG without Finder automation (uses dmgbuild + ds_store)."""

import argparse
import os

import dmgbuild


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True)
    parser.add_argument("--background", required=True)
    parser.add_argument("--icon", required=True)
    parser.add_argument("--dmg", required=True)
    parser.add_argument("--volume-name", required=True)
    args = parser.parse_args()

    for path in (args.app, args.background, args.icon):
        if not os.path.exists(path):
            raise SystemExit(f"missing input: {path}")
    os.makedirs(os.path.dirname(os.path.abspath(args.dmg)), exist_ok=True)

    settings = {
        "filename": os.path.abspath(args.dmg),
        "volume_name": args.volume_name,
        "format": "UDZO",
        "filesystem": "HFS+",
        "files": [os.path.abspath(args.app)],
        "symlinks": {" ": "/Applications"},
        "icon": os.path.abspath(args.icon),
        "background": os.path.abspath(args.background),
        "window_rect": ((110, 90), (480, 545)),
        "default_view": "icon-view",
        "show_status_bar": False,
        "show_tab_view": False,
        "show_toolbar": False,
        "show_pathbar": False,
        "show_sidebar": False,
        "show_icon_preview": False,
        "hide_extensions": ["StealthBrowser.app"],
        "icon_size": 128.0,
        "text_size": 13.0,
        "label_pos": "bottom",
        "icon_locations": {
            "StealthBrowser.app": (240, 116),
            " ": (240, 378),
        },
    }
    dmgbuild.build_dmg(
        os.path.abspath(args.dmg),
        args.volume_name,
        settings=settings,
        lookForHiDPI=True,
    )
    print(f"wrote {args.dmg}")


if __name__ == "__main__":
    main()
