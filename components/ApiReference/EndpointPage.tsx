import type { ParsedOperation, ParsedSpec } from "@/lib/api-types"
import { MethodBadge } from "./MethodBadge"
import { ParamsTable } from "./ParamsTable"
import { SchemaViewer } from "./SchemaViewer"
import { ResponseDocs } from "./ResponseDocs"
import { CodeSamples } from "./CodeSamples"
import { ResponseExample } from "./ResponseExample"
import { ResponseProvider } from "./ResponseContext"
import { ApiPlayground } from "./ApiPlayground"

type Props = {
  operation: ParsedOperation
  spec: ParsedSpec
}

export function EndpointPage({ operation: op, spec }: Props) {
  const defaultCode =
    op.responses.find((r) => r.statusCode.startsWith("2") && r.schema)?.statusCode ?? null

  return (
    <ResponseProvider defaultCode={defaultCode}>
      <div className="flex min-w-0 w-full flex-1 flex-col overflow-hidden">

        {/* Full-width header — title + method + path on their own row */}
        <div className="px-8 pt-8 pb-5 border-b border-gray-100 dark:border-gray-800 shrink-0">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-50 mb-3">{op.summary}</h1>
          <div className="flex items-center gap-3">
            <MethodBadge method={op.method} />
            <code className="text-sm font-mono text-gray-600 dark:text-gray-400">
              {op.path}
            </code>
            {op.deprecated && (
              <span className="text-xs font-medium text-amber-600 bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400 px-2 py-0.5 rounded">
                deprecated
              </span>
            )}
          </div>
        </div>

        {/* Two-column body */}
        <div className="flex min-w-0 flex-1 min-h-0 overflow-hidden">

          {/* Left: description, params, request body, responses */}
          <div className="min-w-0 flex-1 px-8 py-6 max-w-2xl overflow-y-auto">
            {op.description && (
              <div className="text-gray-600 dark:text-gray-400 mb-8 leading-relaxed whitespace-pre-line">
                {op.description}
              </div>
            )}

            <ParamsTable parameters={op.parameters} schemas={spec.schemas} group="path" />
            <ParamsTable parameters={op.parameters} schemas={spec.schemas} group="query" />
            <ParamsTable parameters={op.parameters} schemas={spec.schemas} group="querystring" />
            <ParamsTable parameters={op.parameters} schemas={spec.schemas} group="header" />

            {op.requestBody && (
              <section className="mb-8">
                <div className="flex items-center gap-2 mb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500">
                    Request Body
                  </h3>
                  {op.requestBody.required && (
                    <span className="text-[10px] font-medium text-red-500 tracking-wide">required</span>
                  )}
                </div>
                {op.requestBody.description && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">{op.requestBody.description}</p>
                )}
                <p className="text-xs font-mono text-gray-400 mb-3">{op.requestBody.contentType}</p>
                <div className="rounded-lg border border-gray-200 dark:border-gray-800 px-4 py-2">
                  <SchemaViewer schema={op.requestBody.schema} schemas={spec.schemas} />
                </div>
              </section>
            )}

            <ResponseDocs responses={op.responses} schemas={spec.schemas} />
          </div>

          {/* Right: code samples + interactive response example */}
          <div className="hidden min-w-0 xl:flex xl:w-[520px] xl:shrink-0 flex-col overflow-y-auto">
            <div className="p-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500 mb-3">
                Request
              </p>
              <CodeSamples samples={op.codeSamples} servers={spec.servers} />
              <ResponseExample responses={op.responses} schemas={spec.schemas} />
            </div>
          </div>

        </div>
      </div>
      <ApiPlayground operation={op} servers={spec.servers} schemas={spec.schemas} securitySchemes={spec.securitySchemes} />
    </ResponseProvider>
  )
}
