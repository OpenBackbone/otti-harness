/** An error a user can act on: printed verbatim to the model or the plugin log. */
export class HarnessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "HarnessError"
  }
}
