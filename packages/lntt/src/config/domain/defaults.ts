// The configuration's defaults that more than one area reads: the value a key takes when the file
// leaves it out, beside the rules that check the file (./references.ts).

// board.fields.status.ready: the status an issue moves to when it is ready.
export const DEFAULT_READY = 'Ready'

// delivery.candidate.status: the board statuses a candidate sets when the file leaves them out.
export const CANDIDATE_STATUS = Object.freeze({ inRelease: 'In release', done: 'Done' })
