"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectRecord, RawProject } from "@/lib/projects";
import { inspectDesign } from "@/lib/validation";
import type { AccessoryCatalog, Catalog } from "@/lib/schema";
import { ProjectRequestError, projectRequest } from "@/lib/project-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "./ConfirmDialog";

type Props = {
  id: string;
  raw: RawProject;
  catalog: Catalog;
  accessories: AccessoryCatalog;
  writable: boolean;
};

/**
 * 无效项目的修复面板：展示问题原文与校验问题，
 * 提供一个 JSON 编辑框，修复到校验通过后就地保存（不改 id、不生成副本）。
 */
export function ProjectRepair({ id, raw, catalog, accessories, writable }: Props) {
  const router = useRouter();
  const [text, setText] = useState(raw.text);
  const [baseline, setBaseline] = useState(raw);
  const [operation, setOperation] = useState<"save" | "reload" | null>(null);
  const [refreshing, startTransition] = useTransition();
  const busy = operation !== null || refreshing;
  const dirty = text !== baseline.text;
  const editVersion = useRef(0);
  const active = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<"reload" | "discard" | "leave" | null>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const analysis = useMemo(() => {
    if (!text.trim()) return { design: null, issues: [{ level: "error" as const, path: "(根)", message: "原文为空，请粘贴或输入设计 JSON。" }] };
    try {
      const result = inspectDesign(JSON.parse(text), catalog, accessories);
      if (result.design && result.design.id !== id) {
        return { design: null, issues: [{ level: "error" as const, path: "id", message: `设计 id 必须为 "${id}"，不能修改。` }] };
      }
      return result;
    } catch {
      return { design: null, issues: [{ level: "error" as const, path: "JSON", message: "JSON 无法解析，请检查引号、逗号和括号。" }] };
    }
  }, [text, id, catalog, accessories]);
  const valid = analysis.design != null;
  const displayIssues = !dirty && baseline.issues.length ? baseline.issues : analysis.issues;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!analysis.design || !writable || busy || conflict) return;
    const submittedVersion = editVersion.current;
    setOperation("save");
    setError("");
    setNotice("");
    try {
      const result = await projectRequest<ProjectRecord>(`/api/projects/${id}`, {
        method: "PUT", body: JSON.stringify({ design: analysis.design, fingerprint: baseline.fingerprint }),
      });
      const savedText = JSON.stringify(result.design, null, 2) + "\n";
      setBaseline({ text: savedText, fingerprint: result.fingerprint, updatedAt: result.updatedAt, issues: [] });
      if (editVersion.current !== submittedVersion) {
        setNotice("已保存提交时的版本；之后输入的修复稿仍在此处，尚未保存。");
      } else {
        setText(savedText);
        setNotice("修复已保存。");
        if (active.current) startTransition(() => router.refresh());
      }
    } catch (cause) {
      const status = cause instanceof ProjectRequestError ? cause.status : undefined;
      if (status === 409) {
        setConflict(true);
        setError("文件已被其他客户端修改。当前修复稿仍保留，可先复制；确认「重新读取」后再按最新文件修复。");
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setOperation(null);
    }
  }

  async function reload() {
    if (busy) return;
    const requestedVersion = editVersion.current;
    setOperation("reload");
    setError("");
    setNotice("");
    try {
      const fresh = await projectRequest<{ raw: RawProject }>(`/api/projects/${id}?raw=true`);
      if (editVersion.current !== requestedVersion) {
        setNotice("读取期间有新输入，未替换修复稿或文件指纹；请先保留输入，再重新读取。");
        return;
      }
      setBaseline(fresh.raw);
      setText(fresh.raw.text);
      setConflict(false);
      setNotice("已重新读取文件原文。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setOperation(null);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-2xl content-center gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold">修复项目「{id}」</h1>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          文件未通过校验，无法进入常规编辑器。请在下方修正 JSON，校验通过后就地保存；保存前原文件不会被改动。
        </p>
      </div>

      {displayIssues.length > 0 && (
        <section aria-label="校验问题" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <h2 className="text-sm font-medium text-destructive">校验问题（{displayIssues.length}）</h2>
          <ul className="mt-1.5 list-outside list-disc space-y-1 pl-4 text-xs leading-5 text-destructive">
            {displayIssues.slice(0, 20).map((issue, index) => (
              <li key={index} className="wrap-anywhere">
                {issue.path}{issue.partId ? `（零件 ${issue.partId}）` : ""}：{issue.message}
              </li>
            ))}
            {displayIssues.length > 20 && <li>…其余 {displayIssues.length - 20} 条省略</li>}
          </ul>
        </section>
      )}

      <form onSubmit={save} className="min-w-0 space-y-3">
        <label htmlFor="repair-json" className="block text-sm font-medium">设计 JSON 原文</label>
        <Textarea
          id="repair-json"
          value={text}
          onChange={(event) => { editVersion.current++; setText(event.target.value); setNotice(""); }}
          rows={18}
          spellCheck={false}
          className="font-mono text-xs leading-5"
          readOnly={!writable || refreshing}
          aria-invalid={!valid}
        />
        {!valid && <p role="alert" className="text-xs leading-5 text-destructive">当前内容未通过校验（{analysis.issues.length} 个问题）；修正后可保存。</p>}
        {error && <p role="alert" className="text-xs leading-5 text-destructive wrap-anywhere">{error}</p>}
        {notice && <p role="status" className="text-xs leading-5 text-muted-foreground">{notice}</p>}
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button type="submit" size="touch" disabled={!valid || !writable || busy || conflict}>{operation === "save" ? "保存中…" : "修复并保存"}</Button>
          <Button type="button" size="touch" variant="outline" disabled={busy} onClick={() => dirty ? setConfirmation("reload") : void reload()}>{operation === "reload" ? "读取中…" : "重新读取"}</Button>
          {dirty && (
            <Button type="button" size="touch" variant="ghost" disabled={busy} onClick={() => setConfirmation("discard")}>放弃修改</Button>
          )}
          <Link href="/" prefetch={false} onNavigate={(event) => {
            if (busy || dirty) event.preventDefault();
            if (!busy && dirty) setConfirmation("leave");
          }} className="inline-flex min-h-[var(--control-height)] items-center rounded-lg border px-3 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">返回项目库</Link>
        </div>
      </form>

      <ConfirmDialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}
        title={confirmation === "reload" ? "重新读取文件？" : confirmation === "leave" ? "离开修复页？" : "放弃修改？"}
        description={confirmation === "reload" ? "读取成功后，磁盘上的原文会替换当前修复稿。需要保留时，请取消并先复制文本。"
          : confirmation === "leave" ? "未保存的修复稿将被放弃。" : "当前修复稿将恢复为最近一次读取或保存的文件原文。"}
        confirmLabel={confirmation === "reload" ? "放弃并重新读取" : confirmation === "leave" ? "放弃并离开" : "放弃修改"} destructive
        onConfirm={() => {
          if (busy) return;
          if (confirmation === "reload") { void reload(); return; }
          setText(baseline.text);
          setNotice("");
          if (!conflict) setError("");
          if (confirmation === "leave") router.push("/");
        }} />
    </main>
  );
}
