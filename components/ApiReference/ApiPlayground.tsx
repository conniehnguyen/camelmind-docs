"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import type { ParsedOperation, ParsedServer, ParsedSpec, SchemaObject } from "@/lib/api-types"
import { MethodBadge } from "./MethodBadge"

type Props = { operation: ParsedOperation; servers: ParsedServer[]; schemas: ParsedSpec["schemas"]; securitySchemes: ParsedSpec["securitySchemes"] }
type Result = { status: number; duration: number; headers: string; body: string; error?: string }

function example(schema: ParsedOperation["parameters"][number]["schema"]): string {
  if (schema.example !== undefined) return String(schema.example)
  if (schema.default !== undefined) return String(schema.default)
  if (schema.enum?.length) return String(schema.enum[0])
  if (schema.type === "integer" || schema.type === "number") return String(schema.minimum ?? 1)
  if (schema.type === "boolean") return "true"
  return ""
}

function schemaExample(schema: SchemaObject, schemas: ParsedSpec["schemas"], depth = 0): unknown {
  if (depth > 5) return {}
  if (schema.$ref) return schema.$ref.startsWith("#/components/schemas/") ? schemaExample(schemas[schema.$ref.split("/").pop()!] ?? {}, schemas, depth + 1) : {}
  if (schema.example !== undefined) return schema.example
  if (schema.default !== undefined) return schema.default
  if (schema.enum?.length) return schema.enum[0]
  if (schema.type === "object" || schema.properties) return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, v]) => [k, schemaExample(v, schemas, depth + 1)]))
  if (schema.type === "array") return [schemaExample(schema.items ?? {}, schemas, depth + 1)]
  if (schema.type === "integer" || schema.type === "number") return schema.minimum ?? 1
  if (schema.type === "boolean") return true
  return schema.format === "date" ? "2026-01-01" : "string"
}

function resolveSchema(schema: SchemaObject, schemas: ParsedSpec["schemas"]): SchemaObject {
  if (schema.$ref?.startsWith("#/components/schemas/")) return schemas[schema.$ref.split("/").pop()!] ?? schema
  return schema
}

function BodyFields({ schema, schemas, value, path = [], onChange }: {
  schema: SchemaObject
  schemas: ParsedSpec["schemas"]
  value: unknown
  path?: string[]
  onChange: (path: string[], value: unknown) => void
}) {
  const resolved = resolveSchema(schema, schemas)
  if (resolved.properties) return <div className="space-y-3">{Object.entries(resolved.properties).map(([name, child]) => {
    const childSchema = resolveSchema(child, schemas)
    const childValue = (value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined) ?? schemaExample(childSchema, schemas)
    const childPath = [...path, name]
    if (childSchema.properties) return <fieldset key={name} className="rounded border border-gray-200 p-3 dark:border-gray-700"><legend className="px-1 text-sm font-medium">{name}</legend><BodyFields schema={childSchema} schemas={schemas} value={childValue} path={childPath} onChange={onChange}/>{childSchema.description && <p className="mt-2 text-xs text-gray-500">{childSchema.description}</p>}</fieldset>
    const common = "w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm dark:bg-gray-950"
    return <label key={name} className="block"><span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{name}{resolved.required?.includes(name) && <span className="ml-1 text-red-500">required</span>}</span>
      {childSchema.enum?.length ? <select value={String(childValue ?? "")} onChange={(event) => onChange(childPath, childSchema.enum?.find((option) => String(option) === event.target.value) ?? event.target.value)} className={`cm-select-caret ${common}`}>{childSchema.enum.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select>
        : childSchema.type === "boolean" ? <span className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(childValue)} onChange={(event) => onChange(childPath, event.target.checked)} className="h-4 w-4 accent-[var(--cm-oasis-teal)]"/>Yes</span>
          : childSchema.type === "array" ? <input value={Array.isArray(childValue) ? childValue.join(", ") : ""} onChange={(event) => onChange(childPath, event.target.value.split(",").map((item) => item.trim()).filter(Boolean))} className={common} placeholder="Separate values with commas"/>
            : childSchema.type === "object" ? <textarea value={JSON.stringify(childValue ?? {}, null, 2)} onChange={(event) => { try { onChange(childPath, JSON.parse(event.target.value)) } catch {} }} rows={4} className={`${common} font-mono text-xs`} aria-label={`${name} as JSON`}/>
            : <input type={childSchema.type === "integer" || childSchema.type === "number" ? "number" : childSchema.format === "date" ? "date" : "text"} value={String(childValue ?? "")} min={childSchema.minimum} max={childSchema.maximum} onChange={(event) => onChange(childPath, childSchema.type === "integer" ? (event.target.value === "" ? "" : Number.parseInt(event.target.value, 10)) : childSchema.type === "number" ? (event.target.value === "" ? "" : Number(event.target.value)) : event.target.value)} className={common} placeholder={childSchema.description || name}/>}
      {childSchema.description && <span className="mt-1 block text-xs text-gray-500">{childSchema.description}</span>}</label>
  })}</div>
  return <p className="text-sm text-amber-700 dark:text-amber-300">This request body schema does not define editable fields. Use JSON mode.</p>
}

function setAtPath(source: unknown, path: string[], nextValue: unknown): unknown {
  const root = source && typeof source === "object" && !Array.isArray(source) ? { ...(source as Record<string, unknown>) } : {}
  let current = root
  for (const key of path.slice(0, -1)) {
    const child = current[key]
    current[key] = child && typeof child === "object" && !Array.isArray(child) ? { ...(child as Record<string, unknown>) } : {}
    current = current[key] as Record<string, unknown>
  }
  current[path[path.length - 1]] = nextValue
  return root
}

export function ApiPlayground({ operation, servers, schemas, securitySchemes }: Props) {
  const [open, setOpen] = useState(false)
  const [server, setServer] = useState(servers[0]?.url ?? "")
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(operation.parameters.map((p) => [`${p.in}:${p.name}`, p.example == null ? example(p.schema) : String(p.example)])))
  const [apiKey, setApiKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [body, setBody] = useState(() => operation.requestBody ? JSON.stringify(schemaExample(operation.requestBody.schema, schemas), null, 2) : "")
  const [bodyMode, setBodyMode] = useState<"form" | "json">("form")
  const [bodyModeError, setBodyModeError] = useState("")
  const [language, setLanguage] = useState("curl")
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    const hide = () => setOpen(false)
    window.addEventListener("camelmind:open-playground", show)
    window.addEventListener("camelmind:close-playground", hide)
    return () => {
      window.removeEventListener("camelmind:open-playground", show)
      window.removeEventListener("camelmind:close-playground", hide)
    }
  }, [])
  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener("keydown", closeOnEscape)
    }
  }, [open])
  const securityName = operation.securitySchemes[0]
  const security = securityName ? securitySchemes[securityName] : undefined
  const supportedKeyScheme = security?.type === "apiKey" && security.in === "header"
    || security?.type === "http" && security.scheme?.toLowerCase() === "bearer"
  const apiKeyHeader = security?.type === "apiKey" && security.in === "header" ? (security.name ?? "X-API-Key") : "Authorization"
  const activeServer = servers.find((s) => s.url === server)
  const request = useMemo(() => {
    let path = operation.path
    for (const p of operation.parameters.filter((p) => p.in === "path")) path = path.replace(`{${p.name}}`, encodeURIComponent(values[`path:${p.name}`] ?? ""))
    const query = new URLSearchParams()
    operation.parameters.filter((p) => p.in === "query" && values[`query:${p.name}`]).forEach((p) => query.set(p.name, values[`query:${p.name}`]))
    const querystring = operation.parameters.find((p) => p.in === "querystring")
    const rawQuery = values[`querystring:${querystring?.name}`]?.trim().replace(/^\?/, "")
    return `${server.replace(/\/$/, "")}${path}${query.size ? `?${query}` : rawQuery ? `?${rawQuery}` : ""}`
  }, [operation, server, values])
  const headers = operation.parameters.filter((p) => p.in === "header" && values[`header:${p.name}`]).map((p) => [p.name, values[`header:${p.name}`]])
  if (operation.requestBody) headers.push(["Content-Type", operation.requestBody.contentType])
  if (security && apiKey) headers.push([apiKeyHeader, security.type === "http" && security.scheme?.toLowerCase() === "bearer" ? `Bearer ${apiKey}` : apiKey])
  const codeHeaders = [...headers.filter(([k]) => k !== apiKeyHeader), ...(security && supportedKeyScheme ? [[apiKeyHeader, security.type === "http" ? "Bearer <YOUR_API_KEY>" : "<YOUR_API_KEY>"]] : [])]
  const exampleHeaders = codeHeaders.map(([k, v]) => ` \\\n  -H '${k}: ${v.replaceAll("'", "'\\''")}'`).join("")
  const bodyValue = (() => { try { return JSON.stringify(JSON.parse(body)) } catch { return body } })()
  const code = language === "curl"
    ? `curl -X ${operation.method.toUpperCase()} '${request}'${exampleHeaders}${operation.requestBody ? ` \\\n  -d '${bodyValue.replaceAll("'", "'\\''")}'` : ""}`
    : language === "javascript"
      ? `const response = await fetch(${JSON.stringify(request)}, {\n  method: ${JSON.stringify(operation.method.toUpperCase())},\n  headers: ${JSON.stringify(Object.fromEntries(codeHeaders), null, 2)},${operation.requestBody ? `\n  body: ${JSON.stringify(bodyValue)},` : ""}\n});\nconst data = await response.json();`
      : `import requests\n\nresponse = requests.request(\n    ${JSON.stringify(operation.method.toUpperCase())},\n    ${JSON.stringify(request)},\n    headers=${JSON.stringify(Object.fromEntries(codeHeaders))}${operation.requestBody ? `,\n    data=${JSON.stringify(bodyValue)}` : ""}\n)\nprint(response.status_code, response.text)`

  async function send() {
    if (busy) return
    let parsedBody: unknown
    if (operation.requestBody) {
      if (operation.requestBody.required && !body.trim()) { setResult({ status: 0, duration: 0, headers: "", body: "", error: "A request body is required." }); return }
      try { parsedBody = JSON.parse(body) } catch { setResult({ status: 0, duration: 0, headers: "", body: "", error: "Request body must be valid JSON." }); return }
    }
    const missing = operation.parameters.find((p) => p.required && !values[`${p.in}:${p.name}`])
    if (missing) { setResult({ status: 0, duration: 0, headers: "", body: "", error: `Enter a value for required ${missing.in} parameter “${missing.name}”.` }); return }
    setBusy(true); setResult(null)
    const started = performance.now()
    try {
      const response = await fetch(request, { method: operation.method.toUpperCase(), headers: Object.fromEntries(headers), ...(operation.requestBody ? { body: operation.requestBody.contentType.includes("json") ? JSON.stringify(parsedBody) : body } : {}) })
      const text = await response.text()
      let formatted = text
      try { formatted = JSON.stringify(JSON.parse(text), null, 2) } catch {}
      setResult({ status: response.status, duration: Math.round(performance.now() - started), headers: Array.from(response.headers.entries()).map(([k, v]) => `${k}: ${v}`).join("\n"), body: formatted })
    } catch (error) {
      setResult({ status: 0, duration: Math.round(performance.now() - started), headers: "", body: "", error: `Request failed. The API may be unreachable or may not allow browser requests (CORS). ${error instanceof Error ? error.message : ""}` })
    } finally { setBusy(false) }
  }

  if (!open || typeof document === "undefined") return null
  return createPortal(
    <section role="dialog" aria-modal="true" aria-label={`${operation.summary} API playground`} className="fixed inset-0 z-[100] flex h-dvh w-screen flex-col overflow-hidden bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <header className="flex shrink-0 items-center gap-3 border-b border-gray-200 p-3 dark:border-gray-800 sm:gap-4 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-full bg-gray-100 px-3 py-2 dark:bg-gray-900 sm:px-5">
          <MethodBadge method={operation.method} size="sm" />
          <code className="min-w-0 flex-1 truncate font-mono text-sm text-gray-600 dark:text-gray-300">{request}</code>
          {servers.length > 1 && <label className="hidden shrink-0 items-center gap-2 text-xs text-gray-500 sm:flex">Environment<select aria-label="Environment" value={server} onChange={(e) => { setServer(e.target.value); setApiKey(""); setResult(null) }} className="cm-select-caret rounded border border-gray-300 bg-white px-2 py-1 text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100">{servers.map((s) => <option key={s.url} value={s.url}>{s.description || s.url}</option>)}</select></label>}
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close API playground" title="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"><X size={22} aria-hidden="true" /></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden xl:grid-cols-2">
      <div className="min-h-0 min-w-0 space-y-5 overflow-y-auto p-5 sm:p-8">
        {security && supportedKeyScheme && <div><label className="mb-1 block text-sm font-medium">API key</label><div className="flex gap-2"><input aria-label="API key" type={showKey ? "text" : "password"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-3 py-2 text-sm dark:bg-gray-950" placeholder="Enter API key"/><button onClick={() => setShowKey((v) => !v)} className="text-xs text-gray-600 underline hover:text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current dark:text-gray-300 dark:hover:text-white">{showKey ? "Hide" : "Show"}</button><button onClick={() => setApiKey("")} className="text-xs text-gray-600 underline hover:text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current dark:text-gray-300 dark:hover:text-white">Clear</button></div><p className="mt-1 text-xs text-gray-500">Stored only in this page’s memory; switching environments clears it.</p></div>}
        {security && !supportedKeyScheme && <p className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">This endpoint uses an authentication scheme the playground does not support yet ({security.type}{security.in ? ` in ${security.in}` : ""}). Requests will not be sent with credentials.</p>}
        {!!operation.parameters.length && <div><h3 className="mb-2 text-sm font-semibold">Parameters</h3><div className="space-y-3">{operation.parameters.filter((p) => p.in !== "cookie").map((p) => <label key={`${p.in}:${p.name}`} className="block"><span className="mb-1 flex justify-between text-xs text-gray-600 dark:text-gray-300"><span>{p.name} <span className="text-gray-400">({p.in})</span>{p.required && <b className="ml-1 text-red-500">required</b>}</span></span><input value={values[`${p.in}:${p.name}`] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [`${p.in}:${p.name}`]: e.target.value }))} className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm dark:bg-gray-950" placeholder={p.in === "querystring" ? "filter[name]=...&sort=..." : p.description || p.name}/>{p.description && <span className="mt-1 block text-xs text-gray-500">{p.description}</span>}</label>)}</div></div>}
        {operation.requestBody && <div><div className="mb-2 flex flex-wrap items-center justify-between gap-3"><label className="text-sm font-semibold">Request body <span className="text-xs font-normal text-gray-500">{operation.requestBody.contentType}{operation.requestBody.required ? " · required" : ""}</span></label><div className="inline-flex rounded border border-gray-300 p-0.5 dark:border-gray-700" role="group" aria-label="Request body editor"><button type="button" onClick={() => { try { const parsed = JSON.parse(body); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(); setBodyMode("form"); setBodyModeError("") } catch { setBodyModeError("Fix the JSON body before switching to Form mode.") } }} aria-pressed={bodyMode === "form"} className={`rounded px-2 py-1 text-xs ${bodyMode === "form" ? "bg-gray-200 font-medium text-gray-900 dark:bg-gray-700 dark:text-white" : "text-gray-600 dark:text-gray-300"}`}>Form</button><button type="button" onClick={() => { setBodyMode("json"); setBodyModeError("") }} aria-pressed={bodyMode === "json"} className={`rounded px-2 py-1 text-xs ${bodyMode === "json" ? "bg-gray-200 font-medium text-gray-900 dark:bg-gray-700 dark:text-white" : "text-gray-600 dark:text-gray-300"}`}>JSON</button></div></div>{bodyMode === "json" ? <textarea aria-label="Request body JSON" value={body} onChange={(e) => setBody(e.target.value)} rows={10} spellCheck={false} className="w-full rounded border border-gray-300 bg-white p-3 font-mono text-xs dark:bg-gray-950"/> : <div className="rounded border border-gray-300 bg-white p-3 dark:border-gray-700 dark:bg-gray-950"><BodyFields schema={operation.requestBody.schema} schemas={schemas} value={(() => { try { return JSON.parse(body) } catch { return schemaExample(operation.requestBody!.schema, schemas) } })()} onChange={(path, value) => { try { setBody(JSON.stringify(setAtPath(JSON.parse(body), path, value), null, 2)); setBodyModeError("") } catch { setBodyModeError("Switch to JSON mode to fix the current request body.") } }}/></div>}{bodyModeError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{bodyModeError}</p>}</div>}
        <div className="flex justify-end"><button type="button" disabled={busy || !server || !activeServer || !/^https?:\/\//i.test(server)} onClick={send} className="rounded-full bg-[var(--cm-oasis-teal)] px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Send request"}</button></div>
      </div>
      <div className="min-h-0 min-w-0 space-y-5 overflow-y-auto border-t border-gray-200 bg-gray-50 p-5 dark:border-gray-800 dark:bg-gray-900/40 sm:p-8 xl:border-l xl:border-t-0">
        <section><h3 className="mb-2 text-xs font-semibold uppercase tracking-widest text-gray-400">Request</h3><div className="overflow-hidden rounded-lg border border-gray-700 bg-[#1a1d23]"><div className="flex items-center justify-between border-b border-gray-700 px-3 py-1.5"><select aria-label="Programming language" value={language} onChange={(e) => setLanguage(e.target.value)} className="cm-select-caret rounded border border-gray-700 bg-[#1a1d23] px-2 py-1 text-xs text-gray-200"><option value="curl">cURL</option><option value="javascript">JavaScript</option><option value="python">Python</option></select><button onClick={async () => { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1400) }} className="rounded p-1.5 text-gray-400 transition-colors hover:bg-gray-700 hover:text-gray-100" title={copied ? "Copied" : "Copy code"} aria-label={copied ? "Copied code" : "Copy code"}>{copied ? <svg className="h-4 w-4 text-green-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="m5 12 4 4L19 6" /></svg> : <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="8" y="8" width="13" height="13" rx="2" /><path strokeLinecap="round" strokeLinejoin="round" d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>}</button></div><pre className="max-h-72 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words p-4 text-xs leading-relaxed text-gray-100"><code>{code}</code></pre></div></section>
        <section><h3 className="mb-2 text-xs font-semibold uppercase tracking-widest text-gray-400">Response</h3>{result ? <div className="overflow-hidden rounded-lg border border-gray-700 bg-[#1a1d23]"><div className="flex justify-between border-b border-gray-700 px-3 py-2 text-sm"><b className={result.status >= 200 && result.status < 300 ? "text-green-400" : "text-red-400"}>{result.error ? "Request error" : result.status ? `HTTP ${result.status}` : "Network error"}</b>{result.duration ? <span className="text-xs text-gray-400">{result.duration} ms</span> : null}</div>{result.error && <p className="p-3 text-sm text-red-400">{result.error}</p>}{result.headers && <details className="border-b border-gray-700 p-3 text-xs"><summary className="cursor-pointer font-medium text-gray-300">Response headers</summary><pre className="mt-2 whitespace-pre-wrap text-gray-400">{result.headers}</pre></details>}<pre className="max-h-80 overflow-auto p-3 text-xs text-gray-200">{result.body || (!result.error ? "(empty response body)" : "")}</pre></div> : <div className="rounded-lg border border-dashed border-gray-700 p-6 text-sm text-gray-400">Send a request to inspect its status, headers, and body.</div>}</section>
      </div>
      </div>
    </section>,
    document.body,
  )
}
