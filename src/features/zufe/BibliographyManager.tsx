import { useRef, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import {
	parseBibTeX,
	serializeBibTeX,
	newId,
	type BibliographyEntry,
} from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { useBibliographySelection } from "./bibliography-selection";

/** Oleafly's library table, reduced to the fields needed for thesis references. */
export function BibliographyManager({
	projectId,
	entries,
	onChange,
	busy,
	run,
}: Readonly<{
	projectId: string;
	entries: BibliographyEntry[];
	onChange: (entries: BibliographyEntry[]) => void;
	busy: boolean;
	run: (action: () => Promise<void>) => Promise<void>;
}>) {
	const [selected, setSelected] = useState(() => {
		const request = useBibliographySelection.getState();
		return request.projectId === projectId &&
			entries.some((item) => item.id === request.entryId)
			? request.entryId!
			: (entries[0]?.id ?? "");
	});
	const [query, setQuery] = useState("");
	const [importPreview, setImportPreview] = useState<{ filename: string; entries: BibliographyEntry[] } | null>(null);
	const importAdditions = importPreview?.entries.filter(item => !entries.some(old => old.key === item.key)) ?? [];
	const importDuplicates = (importPreview?.entries.length ?? 0) - importAdditions.length;
	const importInput = useRef<HTMLInputElement>(null);
	const entry = entries.find((item) => item.id === selected);
	const search = query.trim().toLocaleLowerCase();
	const visible = entries.filter(
		(item) =>
			[item.fields.title, item.fields.author, item.fields.year].some((value) =>
				value?.toLocaleLowerCase().includes(search),
			) || !search,
	);
	const patchEntry = (value: Partial<BibliographyEntry>) =>
		onChange(
			entries.map((item) =>
				item.id === selected ? { ...item, ...value } : item,
			),
		);
	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs text-muted-foreground">
					共 {entries.length} 篇文献
				</span>
				<div className="flex items-center gap-2">
					<input
						ref={importInput}
						type="file"
						accept=".bib"
						className="hidden"
						aria-label="导入文献库"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file)
								void run(async () => {
                                    setImportPreview(null);
                                    const additions = parseBibTeX(await file.text());
                                    if (!additions.length) throw new Error("这份文件没有可导入的 BibTeX 文献，请检查文件内容。");
                                    serializeBibTeX(additions);
                                    setImportPreview({ filename: file.name, entries: additions });
								});
						}}
					/>
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => importInput.current?.click()}
					>
						<Upload aria-hidden className="size-3.5" />
						导入文献库 (.bib)
					</Button>
					<Button
						size="sm"
						variant="outline"
						onClick={() => {
							const item: BibliographyEntry = {
								id: newId(),
								key: `ref${newId().replaceAll("-", "")}`,
								type: "article",
								fields: { title: "", author: "", year: "" },
							};
							onChange([...entries, item]);
							setQuery("");
							setSelected(item.id);
						}}
					>
						<Plus aria-hidden className="size-3.5" />
						添加文献
					</Button>
				</div>
			</div>
      {importPreview && (
        <section aria-label="文献导入预览" className="space-y-3 rounded-md border bg-muted/20 p-3">
          <div>
            <p className="text-sm font-medium">导入预览 · {importPreview.filename}</p>
            <p role="status" className="mt-1 text-xs text-muted-foreground">
              将导入 {importAdditions.length} 篇文献
              {importDuplicates > 0 ? `，跳过 ${importDuplicates} 篇已存在的文献` : ""}
              。已有文献不会被覆盖。
            </p>
          </div>
          <div className="max-h-32 overflow-auto rounded-md border bg-background">
            <Table aria-label="待导入文献">
              <TableHeader>
                <TableRow>
                  <TableHead>标题</TableHead>
                  <TableHead>作者</TableHead>
                  <TableHead>年份</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {importAdditions.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{item.fields.title || "未填写题名"}</TableCell>
                    <TableCell>{item.fields.author || "—"}</TableCell>
                    <TableCell>{item.fields.year || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setImportPreview(null)}
            >
              取消导入
            </Button>
            <Button
              size="sm"
              disabled={busy || !importAdditions.length}
              onClick={() => {
                const next = [...entries, ...importAdditions];
                serializeBibTeX(next);
                onChange(next);
                setQuery("");
                setSelected(importAdditions[0]?.id ?? selected);
                setImportPreview(null);
              }}
            >
              导入 {importAdditions.length} 篇文献
            </Button>
          </div>
        </section>
      )}
			{entries.length > 0 && (
				<Input
					aria-label="查找文献"
					placeholder="查找标题、作者或年份"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					className="h-8"
				/>
			)}
			<div className="overflow-hidden rounded-md border">
				<Table
					aria-label="文献列表"
					containerClassName="max-h-52"
					className="table-fixed"
				>
					<TableHeader>
						<TableRow>
							<TableHead scope="col" className="w-[46%]">
								标题
							</TableHead>
							<TableHead scope="col" className="w-[25%]">
								作者
							</TableHead>
							<TableHead scope="col" className="w-[12%]">
								年份
							</TableHead>
							<TableHead scope="col" className="w-[17%]">
								文献类型
							</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{visible.map((item) => (
							<TableRow
								key={item.id}
								data-state={selected === item.id ? "selected" : undefined}
								onClick={() => setSelected(item.id)}
							>
								<TableCell className="py-1.5">
									<button
										type="button"
										aria-label={`编辑文献：${item.fields.title || "未命名文献"}`}
										aria-pressed={selected === item.id}
										onClick={() => setSelected(item.id)}
										className="flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left text-sm transition-colors hover:bg-accent focus-visible:bg-accent motion-reduce:transition-none"
									>
										<span className="truncate font-medium">
											{item.fields.title || "未命名文献"}
										</span>
									</button>
								</TableCell>
								<TableCell className="truncate py-1.5 text-muted-foreground">
									{splitAuthors(item.fields.author ?? "", false).join("；") ||
										"—"}
								</TableCell>
								<TableCell className="py-1.5 text-muted-foreground">
									{item.fields.year || "—"}
								</TableCell>
								<TableCell className="truncate py-1.5 text-muted-foreground">
									{ENTRY_TYPES.find(([type]) => type === item.type)?.[1] ||
										"导入的文献类型"}
								</TableCell>
							</TableRow>
						))}
						{!visible.length && (
							<TableRow>
								<TableCell
									colSpan={4}
									className="py-8 text-center text-muted-foreground"
								>
									{entries.length
										? "没有找到符合条件的文献。"
										: "添加文献，或导入已有的 .bib 文献库。"}
								</TableCell>
							</TableRow>
						)}
					</TableBody>
				</Table>
			</div>
			{entry && (
				<section aria-label="文献信息" className="space-y-3 border-t pt-4">
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-sm font-medium">文献信息</h3>
						<Button
							size="sm"
							variant="ghost"
							aria-label="删除文献"
							onClick={() => {
								const position = entries.findIndex(
									(item) => item.id === entry.id,
								);
								const next = entries.filter((item) => item.id !== entry.id);
								onChange(next);
								setSelected(
									next[Math.min(position, next.length - 1)]?.id ?? "",
								);
							}}
						>
							<Trash2 aria-hidden className="size-3.5" />
							删除
						</Button>
					</div>
					<div className="grid grid-cols-2 gap-3">
						<label className="col-span-2 grid gap-1 text-xs">
							文献类型
							<Select
								value={entry.type}
								onValueChange={(value) => patchEntry({ type: value })}
							>
								<SelectTrigger aria-label="文献类型">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{!ENTRY_TYPES.some(([type]) => type === entry.type) && (
										<SelectItem value={entry.type}>导入的文献类型</SelectItem>
									)}
									{ENTRY_TYPES.map(([type, label]) => (
										<SelectItem key={type} value={type}>
											{label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</label>
						{[
							"title",
							"author",
							"year",
							...(TYPE_FIELDS[entry.type] ?? []),
							"doi",
							"url",
						].map((field) => (
							<label
								key={field}
								className={`grid gap-1 text-xs ${field === "title" || field === "author" ? "col-span-2" : ""}`}
							>
								{FIELD_LABELS[field] ?? field}
								{field === "author" ? (
									<AuthorInput
										key={entry.id}
										value={entry.fields.author ?? ""}
										onChange={(author) =>
											patchEntry({ fields: { ...entry.fields, author } })
										}
									/>
								) : (
									<Input
										value={entry.fields[field] ?? ""}
										onChange={(event) =>
											patchEntry({
												fields: {
													...entry.fields,
													[field]: event.target.value,
												},
											})
										}
									/>
								)}
							</label>
						))}
					</div>
					<p className="text-xs text-muted-foreground">
						多位作者用分号分隔，例如：张三；李四（中英文分号均可）。文献编号按正文引用顺序自动更新。
					</p>
				</section>
			)}
		</div>
	);
}

const ENTRY_TYPES = [
	["article", "期刊论文"],
	["book", "图书"],
	["inproceedings", "会议论文"],
	["mastersthesis", "硕士学位论文"],
	["phdthesis", "博士学位论文"],
	["techreport", "报告"],
	["misc", "其他资料"],
] as const;
const TYPE_FIELDS: Record<string, string[]> = {
	article: ["journal", "volume", "number", "pages"],
	book: ["publisher"],
	inproceedings: ["booktitle", "pages"],
	mastersthesis: ["school"],
	phdthesis: ["school"],
	techreport: ["institution"],
};
const FIELD_LABELS: Record<string, string> = {
	title: "标题",
	author: "作者",
	year: "年份",
	journal: "期刊",
	booktitle: "会议或论文集名称",
	publisher: "出版社",
	school: "学校",
	institution: "机构",
	volume: "卷",
	number: "期",
	pages: "页码",
	doi: "DOI",
	url: "链接",
};

/** BibTeX names keep comma surname notation and braced organization names intact. */
function splitAuthors(source: string, acceptSemicolons: boolean): string[] {
	const authors: string[] = [];
	let depth = 0;
	let start = 0;
	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		if (char === "\\") {
			index++;
			continue;
		}
		if (char === "{") {
			depth++;
			continue;
		}
		if (char === "}") {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (depth !== 0) continue;
		const semicolon = acceptSemicolons && (char === ";" || char === "；");
		const and =
			source.slice(index, index + 3).toLowerCase() === "and" &&
			index > 0 &&
			/\s/.test(source[index - 1]) &&
			/\s/.test(source[index + 3] ?? "");
		if (!semicolon && !and) continue;
		authors.push(source.slice(start, index).trim());
		index += and ? 2 : 0;
		start = index + 1;
	}
	authors.push(source.slice(start).trim());
	return authors.filter(Boolean);
}

function AuthorInput({
	value,
	onChange,
}: Readonly<{ value: string; onChange: (value: string) => void }>) {
	// Keep the typed separator and unfinished name in the field while editing.
	const [draft, setDraft] = useState(() =>
		splitAuthors(value, false).join("；"),
	);
	return (
		<Input
			value={draft}
			placeholder="例如：张三；李四"
			onChange={(event) => {
				const text = event.target.value;
				setDraft(text);
				onChange(splitAuthors(text, true).join(" and "));
			}}
			onBlur={() => setDraft(splitAuthors(value, false).join("；"))}
		/>
	);
}
