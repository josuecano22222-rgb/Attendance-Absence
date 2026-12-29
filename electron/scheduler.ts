/**
 * Minimal daily scheduler. Fires `task` at HH:MM local time, at most once per calendar day.
 * Checks every 30 seconds, so a sleeping laptop catches up on wake. Missed days are handled by the task itself.
 */
export function startDailyAt(hour: number, minute: number, task: () => void, now: () => Date = () => new Date()): () => void {
  let lastFiredOn = '';
  const tick = () => {
    const d = now();
    const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const reached = d.getHours() > hour || (d.getHours() === hour && d.getMinutes() >= minute);
    if (reached && day !== lastFiredOn) {
      lastFiredOn = day;
      task();
    }
  };
  tick();
  const id = setInterval(tick, 30_000);
  return () => clearInterval(id);
}
