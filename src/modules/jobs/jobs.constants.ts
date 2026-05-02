export const JOB_QUEUE_NAMES = {
  URGENCY: "urgency-score",
  ALERT: "alert-dispatch",
  BATCH_EXPIRY: "batch-expiry-check",
  FOLLOW_UP: "follow-up-health-check",
} as const

export const JOB_NAMES = {
  URGENCY_SCORE: "urgency.score",
  ALERT_DISPATCH: "alert.dispatch",
  BATCH_EXPIRY_CHECK: "batch.expiry-check",
  FOLLOW_UP_HEALTH_CHECK: "follow-up.health-check",
} as const

export type AlertDispatchTier = "tier1" | "tier2" | "tier3"

export type UrgencyScoreJobData = {
  requestId: string
}

export type AlertDispatchJobData = {
  requestId: string
  force: boolean
  tier: AlertDispatchTier
}

export type BatchExpiryJobData = {
  checkWindowHours: number
}

export type FollowUpHealthCheckJobData = {
  donationId: string
  userId: string
  requestId?: string
}
