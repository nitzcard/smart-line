// The history of the data job (.github/workflows/deploy.yml): one line per run, newest first, with what each fetch
// from Stride and MOT did. Reads the "Data" annotation scripts/build-data.ts leaves on every run, through the gh
// CLI (logged in). Usage: npm run data:log [-- <runs, default 48>]
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const gh = async <T>(...args: string[]) => JSON.parse((await run('gh', args, { maxBuffer: 64 << 20 })).stdout) as T

interface Run {
  databaseId: number
  createdAt: string
  event: string
  status: string
  conclusion: string
}

const limit = Number(process.argv[2] ?? 48)
const runs = await gh<Run[]>(
  'run',
  'list',
  '--workflow',
  'deploy.yml',
  '--limit',
  String(limit),
  '--json',
  'databaseId,createdAt,event,status,conclusion',
)

/** The run's Data annotation: its headline, then one line per fetch. */
async function report(id: number): Promise<string[] | null> {
  const { jobs } = await gh<{ jobs: { id: number }[] }>('api', `repos/{owner}/{repo}/actions/runs/${id}/jobs`)
  for (const job of jobs) {
    const notes = await gh<{ title: string; message: string }[]>(
      'api',
      `repos/{owner}/{repo}/check-runs/${job.id}/annotations`,
    )
    const data = notes.find((n) => n.title === 'Data')
    if (data) return data.message.split('\n')
  }
  return null
}

const time = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem',
  dateStyle: 'short',
  timeStyle: 'short',
  hourCycle: 'h23',
})
const reports: (string[] | null)[] = []
for (let i = 0; i < runs.length; i += 8)
  reports.push(...(await Promise.all(runs.slice(i, i + 8).map((r) => report(r.databaseId).catch(() => null)))))

console.log('Israel time       trigger            result        fetches')
for (const [i, r] of runs.entries()) {
  const lines = reports[i]
  const result = r.status === 'completed' ? r.conclusion : r.status
  const mark = result === 'success' ? '✓' : result === 'failure' ? '✗' : '·'
  const headline = lines?.[0] ?? (result === 'success' ? '' : result)
  const details = lines ? lines.slice(1).join(' · ') : '(no data report: run before data:log, or it ended early)'
  console.log(
    `${time.format(new Date(r.createdAt))}  ${r.event.padEnd(17)}  ${mark} ${headline.padEnd(11)}  ${details}`,
  )
}
