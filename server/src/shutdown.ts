export type ShutdownStep = () => Promise<void>;

/**
 * Run every shutdown step in order, even if an earlier step fails.
 * This prevents a socket/server close error from leaking the database pool.
 */
export async function closeInOrder(steps: ShutdownStep[]): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, "One or more shutdown steps failed");
  }
}
