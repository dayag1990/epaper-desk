# ICC profile for newspaper print

`WAN-IFRAnewspaper26v5.icc` (newspaper printing, coldset web offset, 26% dot gain) is not stored in this
repository. The worker image installs it from the Ubuntu archive (package `icc-profiles`, section multiverse),
and the code checks its SHA-256 against the print profile before use.

Why not stored here: WAN-IFRA publishes the profile with the statement below and gives no explicit right to
redistribute it. Ubuntu and Debian distribute it in their non-free section, so the image takes it from there.

For a machine without the package: put the file in this folder (git ignores it) or point `PRINT_ICC_DIR` at a
folder that has it. See LICENSE-WAN-IFRA.txt.
