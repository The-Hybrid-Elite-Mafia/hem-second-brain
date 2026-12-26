/** A problem with a message Steven can read. Nothing from GitHub is passed on, in case it holds something private. */
export class Trouble extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}
