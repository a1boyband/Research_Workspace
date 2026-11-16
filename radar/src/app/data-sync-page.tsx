"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, Upload } from "lucide-react";

type Status = { hasPassword: boolean; importStatus?: { state: string; detail: string; at: string } | null };
export function DataSyncPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState("");
  const [importPassword, setImportPassword] = useState("");
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [showImportPassword, setShowImportPassword] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch("/api/v2/data-sync", { cache: "no-store" });
        if (response.ok && active) setStatus(await response.json() as Status);
      } catch { /* Import may be restarting the service. */ }
    };
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const submit = async (action: "configure" | "export" | "import") => {
    setBusy(action); setError(""); setMessage("");
    try {
      let response: Response;
      if (action === "import") {
        if (!file) throw new Error("请选择 .rds 文件");
        if (importPassword.length < 12) throw new Error("请输入导出时使用的密码（至少 12 个字符）");
        const form = new FormData();
        form.set("action", "import"); form.set("file", file); form.set("password", importPassword); form.set("confirm", confirmed ? "yes" : "no");
        response = await fetch("/api/v2/data-sync", { method: "POST", body: form });
      } else {
        response = await fetch("/api/v2/data-sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, password }) });
      }
      if (!response.ok) { const result = await response.json() as { error?: string }; throw new Error(result.error || "操作失败"); }
      if (action === "export") {
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = `radar-${new Date().toISOString().slice(0, 10)}.rds`;
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setMessage("加密数据文件已下载。请自行决定如何将文件传到另一台电脑。");
      } else {
        const result = await response.json() as { message?: string };
        setMessage(result.message || "密码已保存");
        if (action === "configure") setStatus((old) => old ? { ...old, hasPassword: true } : { hasPassword: true });
      }
      if (action === "import") setImportPassword("");
      else setPassword("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(""); }
  };
  return <section className="panel v2-panel data-sync-page">
    <div className="panel-title"><div><h2>数据同步</h2><p>导出加密文件，在另一台电脑选择该文件导入。文件传输方式由你决定。</p></div></div>
    <div className="data-sync-card">
      <h3>导出密码</h3>
      <div className="data-sync-fields">
        <label htmlFor="data-sync-password" className="data-sync-visually-hidden">导出密码</label>
        <div className="data-sync-password-control">
          <input id="data-sync-password" type={showExportPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} placeholder={status?.hasPassword ? "已保存；留空使用已保存的密码" : "设置至少 12 个字符的密码"} />
          <button type="button" aria-label={showExportPassword ? "隐藏导出密码" : "显示导出密码"} aria-pressed={showExportPassword} title={showExportPassword ? "隐藏导出密码" : "显示导出密码"} onClick={() => setShowExportPassword(value => !value)}>{showExportPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button>
        </div>
      </div>
      <div className="data-sync-actions"><button type="button" className="app-action-button" disabled={Boolean(busy) || password.length < 12} onClick={() => void submit("configure")}>保存密码</button><button type="button" className="app-update-button" disabled={Boolean(busy) || (!status?.hasPassword && password.length < 12)} onClick={() => void submit("export")}>{busy === "export" ? "导出中" : "导出数据"}</button></div>
    </div>
    <div className="data-sync-card data-sync-import">
      <h3>导入数据</h3>
      <p className="app-source-note">选择另一台电脑导出的 .rds 文件，并输入导出密码。导入前会备份本机数据库，完成后自动重启服务。</p>
      <div className="data-sync-file-picker">
        <input id="data-sync-file" className="data-sync-visually-hidden" type="file" accept=".rds" aria-describedby="data-sync-file-name" onChange={event => setFile(event.target.files?.[0] || null)} />
        <label htmlFor="data-sync-file" className="data-sync-file-button"><Upload size={16} aria-hidden="true" />选择 .rds 文件</label>
        <span id="data-sync-file-name" role="status" title={file?.name}>{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "尚未选择文件"}</span>
      </div>
      <div className="data-sync-fields">
        <label htmlFor="data-sync-import-password">导入密码</label>
        <div className="data-sync-password-control">
          <input id="data-sync-import-password" type={showImportPassword ? "text" : "password"} autoComplete="off" value={importPassword} onChange={event => setImportPassword(event.target.value)} placeholder="输入导出文件时使用的密码" />
          <button type="button" aria-label={showImportPassword ? "隐藏导入密码" : "显示导入密码"} aria-pressed={showImportPassword} title={showImportPassword ? "隐藏导入密码" : "显示导入密码"} onClick={() => setShowImportPassword(value => !value)}>{showImportPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button>
        </div>
      </div>
      <label className="data-sync-force"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />确认用所选文件覆盖本机现有数据</label>
      <button type="button" className="app-update-button" disabled={Boolean(busy) || !file || !confirmed || importPassword.length < 12} onClick={() => void submit("import")}>{busy === "import" ? "导入中" : "导入数据"}</button>
    </div>
    {status?.importStatus && <p role="status">最近导入：{status.importStatus.state === "success" ? "成功" : status.importStatus.state === "error" ? "失败" : "进行中"} · {status.importStatus.detail}</p>}
    {message && <p role="status">{message}</p>}{error && <p className="notice error-banner" role="alert">{error}</p>}
  </section>;
}
