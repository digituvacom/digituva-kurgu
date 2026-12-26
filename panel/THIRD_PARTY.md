# Third-party notes

The panel ships no third-party code. It relies on facts about Premiere that were
measured and published by **premiere-pro-mcp 1.33.0** (MIT, Copyright (c) 2025
Premiere Pro MCP Contributors): the blend-mode index order, the Volume > Level
scale, trim behaviour of start/end actions, media-time keyframes, the
network-permission form and the delayed frame export.

`test/types/premierepro.d.ts` is `@adobe/premierepro` 27.0.0 (Adobe, Apache-2.0,
see `test/types/LICENSE-adobe-premierepro.txt`). It is used by the tests only and
does not need to be packaged with the plugin.
