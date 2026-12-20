#!/usr/bin/env python3
"""使用 Typst 导出论文及匹配的评阅表，优先使用项目字体。"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FONT_PATH = ROOT / ".zufe/fonts"
PDF_TRAILER = re.compile(rb"\nstartxref\s+\d+\s+%%EOF\s*\Z")
REVIEW_STAMP = re.compile(rb"\n% ZUFE-Thesis-Typst review ([0-9a-f]{64})(?=\nstartxref\s+\d+\s+%%EOF\s*\Z)")


def font_paths(directory: Path) -> list[Path]:
    """依次返回项目字体和环境提供的字体目录；系统匹配由 Typst 完成。"""
    candidates = [directory]
    if extra := os.environ.get("ZUFE_FONT_PATH"):
        candidates.extend(Path(value) for value in extra.split(os.pathsep) if value)
    return list(dict.fromkeys(path.resolve() for path in candidates if path.is_dir()))


@lru_cache(maxsize=1)
def system_font_paths() -> tuple[Path, ...]:
    """复用 Typst 自身的字体发现结果，只调整目录优先级。

    Typst 0.15.1 默认先扫描系统字体；仅传 --font-path 不能保证项目字体优先。
    因此先让 Typst 发现系统目录，再将它们排在项目目录之后交回原生匹配器。
    """
    result = subprocess.check_output(["typst", "fonts", "--variants"], encoding="utf-8")
    directories = []
    for line in result.splitlines():
        if match := re.match(r"^  [├└] (.+?)(?: \(Variable\))?$", line):
            path = Path(match[1])
            if path.is_file():
                directories.append(path.resolve().parent)
    return tuple(dict.fromkeys(directories))


def font_arguments(directory: Path) -> list[str]:
    """项目目录优先；系统目录及内置字体仍可用于缺失字形匹配。"""
    paths = dict.fromkeys([*font_paths(directory), *system_font_paths()])
    arguments = ["--ignore-system-fonts"]
    for path in paths:
        arguments.extend(("--font-path", str(path)))
    return arguments


def _typst_options(fonts: Path, root: Path, inputs: dict[str, str] | None,
                   package_path: Path | None) -> list[str]:
    version = subprocess.check_output(["typst", "--version"], encoding="utf-8").split()
    if version[0] != "typst" or version[1] != "0.15.1":
        raise RuntimeError("请使用官方 Typst 0.15.1，实际为：" + " ".join(version))
    options = ["--root", str(root), "--creation-timestamp", "0"]
    options += font_arguments(fonts)
    if package_path is not None:
        options += ["--package-path", str(package_path)]
    for key, value in (inputs or {}).items():
        options += ["--input", f"{key}={value}"]
    return options


def _run_typst(command: list[str], *, strict: bool) -> str:
    result = subprocess.run(["typst", *command], capture_output=True, encoding="utf-8")
    if result.returncode or (strict and result.stderr.strip()):
        raise RuntimeError(result.stderr or result.stdout or "Typst 编译失败")
    if result.stderr:
        print(result.stderr, file=sys.stderr, end="")
    return result.stdout


def compile_pdf(source: Path, output: Path, *, fonts: Path, inputs: dict[str, str] | None = None,
                root: Path = ROOT, package_path: Path | None = None,
                strict: bool = True) -> None:
    """调用原生 Typst，优先查找指定目录，允许系统和内置字体参与匹配。

    Args:
        source: 根文档路径。
        output: PDF 输出路径；不存在的父目录会被创建。
        fonts: 优先使用的字体目录；目录为空或不存在时继续自动匹配。
        inputs: 传给示例入口的命令行字段覆盖。
        root: Typst 文件访问根目录，不依赖启动脚本的工作目录。
        package_path: 可选的本地 Typst 包目录。
        strict: 验收时将编译警告视为失败；普通写作仍显示警告并输出 PDF。
    """
    output.parent.mkdir(parents=True, exist_ok=True)
    options = _typst_options(fonts, root, inputs, package_path)
    _run_typst(["compile", *options, str(source), str(output)], strict=strict)


def _mark_review(path: Path) -> None:
    # 将整份原始 PDF 的摘要放在交叉引用表之后，保留原有对象偏移量。
    pdf = path.read_bytes()
    trailer = PDF_TRAILER.search(pdf)
    if trailer is None:
        raise ValueError("独立评阅表 PDF 不完整")
    stamp = b"\n% ZUFE-Thesis-Typst review " + hashlib.sha256(pdf).hexdigest().encode("ascii")
    path.write_bytes(pdf[:trailer.start()] + stamp + pdf[trailer.start():])


def _generated_review(path: Path) -> bool | None:
    """True 表示本模板生成且未经修改，False 表示外来或已编辑，None 表示不存在。"""
    try:
        if not stat.S_ISREG(path.lstat().st_mode):
            return False
        with path.open("rb") as stream:
            size = stream.seek(0, os.SEEK_END)
            stream.seek(max(size - 256, 0))
            if not REVIEW_STAMP.search(stream.read()):
                return False
            stream.seek(0)
            pdf = stream.read()
    except FileNotFoundError:
        return None
    stamp = REVIEW_STAMP.search(pdf)
    if stamp is None:
        return False
    original = pdf[:stamp.start()] + pdf[stamp.end():]
    return hashlib.sha256(original).hexdigest().encode("ascii") == stamp[1]


@contextmanager
def _publish_lock(output: Path) -> Iterator[None]:
    """同目录的两个成品一起发布，进程退出时由系统释放锁。"""
    if os.name == "nt":
        import msvcrt

        key = hashlib.sha256(os.fsencode(os.path.normcase(output.resolve()))).hexdigest()
        with (Path(tempfile.gettempdir()) / f"zufe-thesis-{key}.lock").open("a+b") as lock:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            yield
    else:
        import fcntl

        directory = os.open(output.parent, os.O_RDONLY)
        try:
            fcntl.flock(directory, fcntl.LOCK_EX)
            yield
        finally:
            os.close(directory)


def export_thesis(source: Path, output: Path, *, fonts: Path, inputs: dict[str, str] | None = None,
                  root: Path = ROOT, package_path: Path | None = None, strict: bool = True) -> Path | None:
    """按模板解析的配置输出论文，另存评阅表时返回它的路径。

    两份 PDF 均编译成功后才发布。同名的手工文件或已批注评阅表会保留，
    阻止覆盖时抛出 FileExistsError。字体、根目录及严格模式与 compile_pdf 相同。
    """
    if output.suffix.lower() != ".pdf":
        raise ValueError("论文 PDF 的输出文件名须以 .pdf 结尾")
    options = _typst_options(fonts, root, inputs, package_path)
    plan = json.loads(_run_typst(["eval", *options, "--input", "zufe-output=plan", "--in", str(source),
                                  "query(<zufe-review-plan>).first().value"], strict=strict))
    mode = plan["mode"]
    options += ["--input", "zufe-export-key=" + plan["key"]]
    review = output.with_name(output.stem + "-review.pdf")
    anonymous_append = plan["anonymous"] and mode == "append"
    if anonymous_append:
        mode = "separate"

    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".zufe-export-", dir=output.parent) as directory:
        staging = Path(directory)
        thesis_pdf, review_pdf = staging / "thesis.pdf", staging / "review.pdf"
        _run_typst(["compile", *options, str(source), str(thesis_pdf)], strict=strict)
        if mode == "separate":
            _run_typst(["compile", *options, "--input", "zufe-output=review", str(source), str(review_pdf)],
                       strict=strict)
            _mark_review(review_pdf)

        with _publish_lock(output):
            owned = _generated_review(review)
            if mode == "separate" and owned is False:
                raise FileExistsError(f"请先将已有的评阅表改名或移走，再生成新表：{review}")
            # 暂存旧表；主文件被阅读器锁定等发布错误不能损坏上次的成套输出。
            backup = staging / "previous-review.pdf"
            if owned:
                review.replace(backup)
            try:
                if mode == "separate":
                    review_pdf.replace(review)
                thesis_pdf.replace(output)
            except OSError:
                if backup.exists():
                    backup.replace(review)
                elif mode == "separate" and not review_pdf.exists():
                    review.unlink(missing_ok=True)
                raise
    if anonymous_append:
        print("为符合匿名要求，review-form: append 已自动按 separate 执行。"
              f"评阅表单独保存为「{review.name}」，盲审请只提交论文主 PDF。", file=sys.stderr)
    return review if mode == "separate" else None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--degree", choices=("bachelor", "master", "doctor"))
    parser.add_argument("--report-style", choices=("0", "1", "2"))
    parser.add_argument("--review-form", choices=("append", "separate", "none"))
    parser.add_argument("--anonymous", action="store_true", default=None)
    parser.add_argument("--no-provenance", action="store_true", default=None)
    parser.add_argument("--font-path", type=Path, default=FONT_PATH)
    parser.add_argument("--output", type=Path, default=ROOT / "_output/index.pdf")
    args = parser.parse_args()
    inputs = {}
    if args.degree is not None:
        inputs["degree"] = args.degree
    if args.report_style is not None:
        inputs["report-style"] = args.report_style
    if args.review_form is not None:
        inputs["review-form"] = args.review_form
    if args.anonymous:
        inputs["anonymous"] = "true"
    if args.no_provenance:
        inputs["provenance"] = "false"
    if args.output.suffix.lower() != ".pdf":
        # 其它扩展名仍由原生 Typst 推断格式，例如按页导出的 SVG。
        compile_pdf(ROOT / "index.typ", args.output, fonts=args.font_path, inputs=inputs, strict=False)
        print(args.output.resolve())
        return
    review = export_thesis(ROOT / "index.typ", args.output, fonts=args.font_path, inputs=inputs, strict=False)
    print(args.output.resolve())
    if review is not None:
        print(review.resolve())


if __name__ == "__main__":
    main()
