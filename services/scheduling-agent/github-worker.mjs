/**
 * Server dispatch or scheduled polling starts one queue attempt without a browser.
 * v38 trusted database transition gate now matches the approved 30km automatic limit.
 * Disabled means idle on EVERY trigger; no implicit shadow calculation.
 */
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {setPlanningPerfEnabled, resetPlanningPerfReport, flushPlanningPerfReport} from '../../frontend/src/screens/course-scheduling-perf.js';
import {runOneSchedulingAgentJob} from './runner.mjs';
import {
  createGithubWorkerTransport,createGithubAgentBackend
} from './github-adapter.mjs';

async function main(){
  const requests = {};
  const transport=createGithubWorkerTransport({onRequest(action, elapsedMs) {
    const stats = requests[action] ||= {calls:0,totalMs:0};
    stats.calls++;
    stats.totalMs += Math.round(elapsedMs);
  }});
  const probe=await transport.call('probe');
  if(probe?.ready!==true)throw Error('worker_oidc_probe_failed');
  if(probe.enabled!==true || probe.atomicCompletion!==true) {
    return {status:'idle',reason:'worker_cutover_disabled'};
  }

  const backend=createGithubAgentBackend(transport);
  const delay = monitorEventLoopDelay({resolution:20});
  const start = performance.now();
  let lastPhase = '', lastPhaseAt = start, lastReported = 0;
  const phases = [];
  delay.enable();
  setPlanningPerfEnabled(true);
  resetPlanningPerfReport('server-worker');
  let result;
  try {
    result = await runOneSchedulingAgentJob({backend, onProgress({phase, completed, total}) {
      const now = performance.now();
      if (phase !== lastPhase) {
        if (lastPhase) phases.push({phase:lastPhase,ms:Math.round(now-lastPhaseAt)});
        lastPhase = phase;
        lastPhaseAt = now;
        lastReported = 0;
      } else if (completed !== total && completed < lastReported + 10) return;
      lastReported = completed;
      process.stdout.write(JSON.stringify({event:'planning_progress',phase,completed,total})+'\n');
    }});
    return result;
  } finally {
    delay.disable();
    if (lastPhase) phases.push({phase:lastPhase,ms:Math.round(performance.now()-lastPhaseAt)});
    const {counters} = flushPlanningPerfReport({log:false});
    process.stdout.write(JSON.stringify({event:'planning_metrics',wallMs:Math.round(performance.now()-start),
      maxEventLoopIntervalMs:delay.max/1e6, phases, requests, counters, snapshot:result?.metrics})+'\n');
  }
}

try{
  const result=await main();
  // Never print instructor/school information, OAuth claims, routes or raw
  // exceptions: failure codes are restricted to a fixed safe alphabet.
  const failureCode=String(result.failureCode||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60);
  process.stdout.write(JSON.stringify({
    status:result.status,jobId:result.jobId||null,
    failureCode:failureCode||null,engineVersion:result.engineVersion||null,
    rowCount:result.rowCount??null,
    sourceRevision:result.sourceRevision??null,
    workspaceRevision:result.workspaceRevision??null
  })+'\n');
  if(result.status==='failed')process.exitCode=1;
}catch(error){
  const raw=String(error?.code||error?.message||'worker_unexpected_error');
  const code=raw.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,50)||'worker_unexpected_error';
  process.stdout.write(JSON.stringify({status:'failed',failureCode:code})+'\n');
  process.exitCode=1;
}
