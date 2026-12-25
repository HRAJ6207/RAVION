/**
 * RAVION Developer MCP Tool Inspector Panel
 *
 * Only rendered when Advanced / Developer Controls are explicitly enabled.
 * Connects directly to `/api/mcp/tools`, `/api/mcp/tools/invoke`, and `/api/mcp/audit`.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Wrench,
  Play,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { intelligenceClient } from '../services/intelligenceClient.ts';
import {
  McpAuditLogEntry,
  McpToolCallResponse,
  McpToolDefinition,
} from '../packages/mcp/types.ts';

export const McpInspectorPanel: React.FC = () => {
  const [tools, setTools] = useState<McpToolDefinition[]>([]);
  const [auditLogs, setAuditLogs] = useState<McpAuditLogEntry[]>([]);
  const [selectedToolName, setSelectedToolName] = useState<string>('');
  const [paramsJson, setParamsJson] = useState<string>('{}');
  const [userApproved, setUserApproved] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [lastResponse, setLastResponse] = useState<McpToolCallResponse | null>(null);

  const loadMcpData = useCallback(async () => {
    setIsLoading(true);
    const [toolList, logs] = await Promise.all([
      intelligenceClient.listMcpTools(),
      intelligenceClient.getMcpAuditLogs(),
    ]);
    setTools(toolList);
    setAuditLogs(logs);
    setSelectedToolName((prev) => prev || toolList[0]?.name || '');
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void loadMcpData();
  }, [loadMcpData]);

  const selectedTool = tools.find((t) => t.name === selectedToolName) || null;

  const handleSelectTool = (tool: McpToolDefinition) => {
    setSelectedToolName(tool.name);
    setUserApproved(false);
    setParseError(null);
    setLastResponse(null);
    if (tool.name === 'workspace_list_directory') {
      setParamsJson('{\n  "relativePath": "."\n}');
    } else {
      setParamsJson('{}');
    }
  };

  const handleRunTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTool) return;
    setParseError(null);

    let parsedParams: Record<string, unknown> = {};
    try {
      const raw = paramsJson.trim() || '{}';
      const val = JSON.parse(raw);
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        setParseError('Parameters must be a valid JSON object.');
        return;
      }
      parsedParams = val as Record<string, unknown>;
    } catch {
      setParseError('Invalid JSON syntax in parameters.');
      return;
    }

    setIsRunning(true);
    const result = await intelligenceClient.invokeMcpTool({
      toolName: selectedTool.name,
      parameters: parsedParams,
      userApproved,
    });
    setLastResponse(result);
    setIsRunning(false);

    const updatedLogs = await intelligenceClient.getMcpAuditLogs();
    setAuditLogs(updatedLogs);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
      {/* Left: Registered Tools & Invocation Form */}
      <section className="lg:col-span-6 revion-glass-card p-4 sm:p-5 space-y-4 h-fit">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-cyan-400" />
              <span>MCP Tool Inspector</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Inspect registered server tools, run governed checks, and review execution audits.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadMcpData()}
            className="text-xs font-mono text-cyan-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Reload</span>
          </button>
        </div>

        {/* Tool Selector List */}
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-slate-300 block">
            Registered Tools ({tools.length})
          </span>
          {tools.length === 0 ? (
            <div className="p-4 rounded-xl bg-black/40 border border-dashed border-white/10 text-xs text-slate-400 text-center">
              {isLoading ? 'Loading registered tools...' : 'No MCP tools registered.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {tools.map((tool) => {
                const active = tool.name === selectedToolName;
                return (
                  <button
                    key={tool.name}
                    type="button"
                    onClick={() => handleSelectTool(tool)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                        : 'bg-black/40 border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <div className="font-mono text-xs font-semibold truncate">{tool.name}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                      {tool.description}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                      <span>{tool.requiredPermission}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tool.requiresApproval ? 'Approval required' : 'Direct call'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Invocation Controls */}
        {selectedTool && (
          <form onSubmit={handleRunTool} className="space-y-3 pt-2 border-t border-white/10">
            <div>
              <label
                htmlFor="mcp-params-json"
                className="block text-[11px] font-medium text-slate-300 mb-1"
              >
                Parameters (JSON)
              </label>
              <textarea
                id="mcp-params-json"
                rows={4}
                value={paramsJson}
                onChange={(e) => setParamsJson(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/15 font-mono text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            {selectedTool.requiresApproval && (
              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-950/25 border border-amber-400/30 text-xs text-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={userApproved}
                  onChange={(e) => setUserApproved(e.target.checked)}
                  className="accent-cyan-400"
                />
                <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Confirm explicit operator approval for this tool execution</span>
              </label>
            )}

            {parseError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-400/35 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{parseError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isRunning}
              className="w-full py-2 px-4 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-xs font-semibold text-cyan-100 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isRunning ? 'Executing...' : `Invoke ${selectedTool.name}`}</span>
            </button>
          </form>
        )}

        {lastResponse && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-2 ${
              lastResponse.success
                ? 'bg-emerald-950/25 border-emerald-400/35 text-emerald-100'
                : 'bg-rose-950/25 border-rose-400/35 text-rose-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold">
                {lastResponse.success ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                )}
                {lastResponse.success ? 'Execution Succeeded' : 'Execution Rejected'}
              </span>
              <span className="tabular-nums text-slate-300">{lastResponse.executionTimeMs}ms</span>
            </div>
            {lastResponse.error ? (
              <p className="text-xs text-rose-200 break-words">{lastResponse.error}</p>
            ) : (
              <pre className="p-2.5 rounded-lg bg-black/50 border border-white/10 font-mono text-[11px] text-slate-200 overflow-x-auto max-h-48">
                {JSON.stringify(lastResponse.content, null, 2)}
              </pre>
            )}
          </div>
        )}
      </section>

      {/* Right: Audit Log History */}
      <section className="lg:col-span-6 revion-glass-card p-4 sm:p-5 flex flex-col gap-3 min-h-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-violet-400" />
            <span>MCP Execution Audit Log</span>
          </h3>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {auditLogs.length} record{auditLogs.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {auditLogs.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl bg-black/35 border border-dashed border-white/10 text-xs text-slate-400">
              No MCP tool invocations recorded yet.
            </div>
          ) : (
            auditLogs.map((entry) => (
              <div
                key={entry.id}
                className="p-3 rounded-xl bg-black/45 border border-white/10 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-cyan-200">{entry.toolName}</span>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <span className={entry.success ? 'text-emerald-300' : 'text-rose-300'}>
                      {entry.success ? 'OK' : 'DENIED'}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="text-slate-400 tabular-nums">{entry.executionTimeMs}ms</span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {new Date(entry.timestamp).toLocaleString()}
                </div>
                {entry.error && (
                  <p className="text-[11px] text-rose-300 break-words">{entry.error}</p>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
