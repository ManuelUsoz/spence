import { Schema } from 'effect';

export class IssueTrackerError extends Schema.TaggedError<IssueTrackerError>()(
  'IssueTrackerError',
  {
    reason: Schema.Literals([
      'NotAuthenticated',
      'TokenExpired',
      'Forbidden',
      'NotFound',
      'RateLimited',
      'UnsupportedCapability',
      'NetworkUnavailable',
      'TrackerUnavailable',
      'TrackerError',
    ]),
    detail: Schema.String,
    resetAt: Schema.optionalKey(Schema.Number),
  },
) {}
