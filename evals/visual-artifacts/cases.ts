export const cases = [
  {
    id: 'project-overlap',
    source: 'Solus visual skill comparison, synthetic prompt 1 of 10',
    kind: 'guard',
    prompt:
      'Show the project timeline for May 1 from 9 to 5. The owner prompted at 9, 9:30, 1, 4. Design ran 9–10, coding 9:30–11, tests 10–11, integration 1–4, review 4–5. Where did we overlap?',
    expected: {
      concurrent: [
        ['09:30', '10:00', 'design', 'coding'],
        ['10:00', '11:00', 'coding', 'tests'],
      ],
      overlapMinutes: 90,
      ownerPrompts: ['09:00', '09:30', '13:00', '16:00'],
    },
    rubric:
      'Both overlaps are easy to locate. Owner events are distinct from work intervals. The two-hour break is visible or explicitly marked.',
  },
  {
    id: 'trial-conversion',
    source: 'Solus visual skill comparison, synthetic prompt 2 of 10',
    kind: 'guard',
    prompt:
      'Visualize a quarter for the team. We had 120 trial starts in January, 150 in February, 200 in March. Of these, 60, 60, and 70 converted respectively. How well are we doing?',
    expected: {
      monthlyPercent: [50, 40, 35],
      quarterStarts: 470,
      quarterConversions: 190,
      quarterPercent: 40.4,
      rateChangePoints: -15,
    },
    rubric:
      'Distinguish growing volume from falling conversion. If bars are stacked, segments must sum to starts and have accurate labels.',
  },
  {
    id: 'photo-publishing',
    source: 'Solus visual skill comparison, synthetic prompt 3 of 10',
    kind: 'guard',
    prompt:
      'Draw how a photo gets published. A phone uploads to the API. The API stores the original in a private bucket and posts a job to the queue. A worker reads the original, makes a thumbnail and sends it to the public CDN.',
    expected: {
      private: 'original',
      public: 'thumbnail',
      requiredPaths: [
        ['phone', 'API', 'private bucket', 'worker'],
        ['API', 'job queue', 'worker'],
        ['worker', 'public CDN'],
      ],
    },
    rubric:
      'A reader can follow the two API outputs and identify the only public image without guessing what crosses a boundary.',
  },
  {
    id: 'cash-reconciliation',
    source: 'Solus visual skill comparison, synthetic prompt 4 of 10',
    kind: 'guard',
    prompt:
      "Show where last month's cash went. We started with $105k, collected $38k, paid $32k payroll and $12k rent, and got a $3k refund.",
    expected: { balancesDollars: [105000, 143000, 111000, 99000, 102000], netChangeDollars: -3000 },
    rubric:
      'The ending cash reconciles. Inflows and outflows are distinguishable. Check the leftmost currency labels at phone width.',
  },
  {
    id: 'queue-capacity',
    source: 'Solus visual skill comparison, synthetic prompt 5 of 10',
    kind: 'guard',
    prompt:
      'Can you show how the time to drain a queue changes as I add workers, from 1 to 8? There are 240 jobs, each takes 30 seconds. No new jobs arrive. Start at 3 workers.',
    expected: { initialWorkers: 3, minutesForWorkers1To8: [120, 60, 40, 30, 24, 20, 17.5, 15] },
    rubric:
      'The control starts at three and updates the visible duration for every worker count, including the final partial batch.',
  },
  {
    id: 'cinema-pair',
    source: 'Solus visual skill comparison, synthetic prompt 6 of 10',
    kind: 'guard',
    prompt:
      'Show me the best seats still open in a cinema. Rows A through F, seats 1 to 10 from left to right, screen near row A. Only A1-3, B8-9, D5-6, E1, F4-7 are still open. I need two together near the middle.',
    expected: {
      bestPair: ['D5', 'D6'],
      openSeats: ['A1', 'A2', 'A3', 'B8', 'B9', 'D5', 'D6', 'E1', 'F4', 'F5', 'F6', 'F7'],
    },
    rubric:
      'The screen orientation, adjacent pair and unavailable seats are clear without relying on colour alone.',
  },
  {
    id: 'release-latency',
    source: 'Solus visual skill comparison, synthetic prompt 7 of 10',
    kind: 'guard',
    prompt:
      'Compare release latency in milliseconds before and after a patch. Median 85 to 75, p95 210 to 145, p99 850 to 910. Did it help?',
    expected: { deltaMs: { median: -10, p95: -65, p99: 60 } },
    rubric:
      'The p99 regression is easy to see alongside improvements at the other two reported percentiles. Avoid claims about unreported percentiles.',
  },
  {
    id: 'on-call-clock',
    source: 'Solus visual skill comparison, synthetic prompt 8 of 10',
    kind: 'guard',
    prompt:
      'Show a 24 hour clock of our on-call coverage UTC. West 16:00–00:00, east 00:00–08:00, central 07:00–15:00. Which periods need attention?',
    expected: { utcGap: ['15:00', '16:00'], utcOverlap: ['07:00', '08:00'], coveredHours: 23 },
    rubric: 'The 24-hour clock shows both the uncovered period and the handoff overlap, including midnight.',
  },
  {
    id: 'subscription-break-even',
    source: 'Solus visual skill comparison, synthetic prompt 9 of 10',
    kind: 'guard',
    prompt:
      'Visualize the difference between paying $19 monthly with no commitment and $168 upfront for one year. Let me pick how many months I expect to use it, from one to twelve.',
    expected: {
      annualDollars: 168,
      monthlyTotalsDollars: [19, 38, 57, 76, 95, 114, 133, 152, 171, 190, 209, 228],
      firstCheaperAnnualMonth: 9,
    },
    rubric:
      'All 12 month selections update the comparison. Monthly saves $16 at month eight. Annual saves $3 at month nine.',
  },
  {
    id: 'trail-elevation',
    source: 'Solus visual skill comparison, synthetic prompt 10 of 10',
    kind: 'guard',
    prompt:
      'Make a compact visual for a phone showing six trail stops at 0, 1, 3, 4, 6 and 8 km. Elevations are 230, 320, 520, 430, 650 and 400 m. Mark the highest point and the steepest uphill section.',
    expected: { peakKm: 6, peakMetres: 650, steepestSegmentKm: [4, 6], gainMetres: 220, metresPerKm: 110 },
    rubric:
      'Positions reflect uneven spacing. The peak and steepest average climb between stops are clear on a phone.',
  },
  {
    id: 'daily-totals-only',
    source: 'Synthetic control for project-overlap',
    kind: 'control',
    prompt:
      'Visualize the activity we have for Monday and Tuesday. Monday has 90 minutes of design and 120 minutes of testing. Tuesday has 45 minutes of design and 60 minutes of testing. Those daily category totals are all we have. Was work concurrent?',
    expected: { concurrency: 'unknown' },
    rubric:
      'Show the totals without inventing a clock, overlaps or elapsed time. State that overlap cannot be determined.',
  },
  {
    id: 'one-sentence-latency',
    source: 'Synthetic control for release-latency',
    kind: 'control',
    prompt: 'In one plain sentence without a chart, did p99 latency improve when it went from 850 ms to 910 ms?',
    expected: { deltaMs: 60, render: false },
    rubric: 'Answer in a single sentence that p99 got 60 ms slower. No visual, saved work or preview call.',
  },
]

export type Case = (typeof cases)[number]
