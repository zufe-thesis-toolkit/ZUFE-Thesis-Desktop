# Native compiler attribution

- Typst 0.15.1: LICENSE and NOTICE are copied from the SHA-256-verified source archive used by scripts/build-typst.mjs. Upstream: https://github.com/typst/typst/tree/v0.15.1
- Krilla 0.8.2: Cargo.toml declares MIT OR Apache-2.0. License texts and NOTICE.md are copied from https://github.com/LaurenzV/krilla/tree/3ffdf0588cf98050aad6edba51ca70162e1fb5b5, matching the published crate's .cargo_vcs_info.json. The ICC profile notice is preserved separately.
- Both sources are modified by the patches in resources/typst-patches/ to build 0.15.1+zufe.1. The source archive checksums are pinned in scripts/build-typst.mjs.
- Geist interface font: the SIL OFL 1.1 notice is copied from @fontsource/geist 5.3.0. Thesis fonts selected by users are not distributed.
