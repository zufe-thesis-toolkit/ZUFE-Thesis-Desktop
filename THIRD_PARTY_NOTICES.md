# ZUFE Thesis Desktop — additional source notices

This application was derived from the complete Oleafly desktop codebase at commit
`c7589760b1153d2ee6a5b92849a8538c1bf9790c`.
The current product removes unrelated platform modules while retaining and adapting
Oleafly UI, toolbar, settings and preview components.
The original [NOTICE](NOTICE), [LICENSE](LICENSE), and
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) are retained. Oleafly files
remain under their original AGPL-3.0-or-later terms and copyright notices.

The thesis editor in `packages/zufe-thesis-editor/` incorporates and adapts
ortic/typst-wysiwyg at `0464c04d70a360535703481fe0b97a21ff453708`.
Its original [MIT license](licenses/typst-wysiwyg-MIT.txt) is retained.
The thesis-specific model and desktop integration are additions to this fork.

The vendored thesis template is ZUFE-Thesis-Typst at
`019b424a0509662f3e12fa2205864b195fb84d52`. Its original Apache-2.0 and
associated component notices remain under
[resources/template/](resources/template/README.md). File hashes and changes are
recorded in [source-lock.json](resources/template/source-lock.json).
The CSL resource retains its own CC BY-SA 3.0 notice.

The dedicated patched Typst compiler is the only bundled document compiler. Its source versions, patches, notices and Krilla
licenses are recorded in [licenses/native-compiler-sources.md](licenses/native-compiler-sources.md).
The private thesis fonts used for local validation are not distributed.
Existing open-source interface fonts retain their original licenses.

davidbuenov/dbv-typst-editor at `575c8fb100679f2b95a970223393c7269091cf63`
informs the frame traversal and span classification adapted in
`resources/typst-patches/zufe-layout.rs`. Its [MIT license](licenses/dbv-typst-editor-MIT.txt)
is retained. The application adds school-template provenance, serializer byte
maps, and a persistent Typst CLI worker; it does not embed DBV’s whole engine.

The inherited full dependency report is retained as provenance; removed dependencies
are not thereby included in the current runtime.
This notice supplements that report; it does not replace
the license of any original file. See the [source map](docs/upstream-source-map.md)
for the concrete source paths used by the fork.
