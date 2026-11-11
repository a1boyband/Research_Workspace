/** Task types routed to the configured lightweight model (Luna).
 * Unknown and mixed analytical tasks stay on the reasoning model (Sol).
 */
const lightweightTasks = new Set([
  "responses-web-search",
  "local-source-extract",
  "stock-participant-screen",
  "technology-forecast-selection",
  "technology-forecast-institution",
  "technology-candidate-outlook",
]);

export function modelForTask(profile: { model: string; taskModel: string }, kind: string): string {
  return lightweightTasks.has(kind) ? profile.taskModel : profile.model;
}
