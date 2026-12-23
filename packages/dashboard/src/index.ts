// Public entry point of @greenwright/dashboard: the dashboard `greenwright start` serves (ADR-0024).
export { DASHBOARD_ADDRESS, startDashboardServer } from "./server.js";
export type { DashboardServer, DashboardServerOptions, DashboardSource } from "./server.js";
export { probeDashboard } from "./probe.js";
export type { ProbeResult } from "./probe.js";
export { RECENT, createDashboardSource } from "./source.js";
export type { AgentView, DashboardSourceOptions, IssueDetailsView, IssueView, Overview, ReadyIssue, RepoView } from "./source.js";
