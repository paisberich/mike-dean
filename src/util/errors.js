/** An error caused by Discord user input; the message is safe to show to that user. */
export class UserInputError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'UserInputError';
  }
}

/** The request body exceeded the configured cap. */
export class BodyTooLargeError extends Error {
  constructor() {
    super('Request body too large');
    this.name = 'BodyTooLargeError';
  }
}
