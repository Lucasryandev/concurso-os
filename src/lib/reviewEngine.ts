import { addDays, format } from 'date-fns'

type TopicStatus = 'studying' | 'review' | 'mastered'

export interface ReviewResult {
  nextReviewDate: string
  newIntervalDays: number
  newEaseFactor: number
  newStatus: TopicStatus
}

export function calculateNextReview(params: {
  totalQuestions: number
  totalCorrect: number
  currentIntervalDays: number
  currentEaseFactor: number
}): ReviewResult {
  const { totalQuestions, totalCorrect, currentIntervalDays, currentEaseFactor } = params
  const accuracy = totalQuestions > 0 ? (totalCorrect / totalQuestions) * 100 : 0
  const today = new Date()

  // Ainda não atingiu o mínimo de 30 questões no tópico
  if (totalQuestions < 30) {
    return {
      nextReviewDate: format(addDays(today, 1), 'yyyy-MM-dd'),
      newIntervalDays: 1,
      newEaseFactor: currentEaseFactor,
      newStatus: 'studying',
    }
  }

  // Abaixo de 70% de acerto: reforço rápido
  if (accuracy < 70) {
    const newEase = Math.max(1.3, Number((currentEaseFactor - 0.2).toFixed(2)))
    return {
      nextReviewDate: format(addDays(today, 1), 'yyyy-MM-dd'),
      newIntervalDays: 1,
      newEaseFactor: newEase,
      newStatus: 'studying',
    }
  }

  // Entre 70% e 84%: progressão padrão (1 -> 3 -> 7 -> 15 -> 30...)
  let nextInterval = 3
  if (accuracy >= 85) {
    const newEase = Math.min(3.0, Number((currentEaseFactor + 0.15).toFixed(2)))
    if (currentIntervalDays <= 1) nextInterval = 3
    else if (currentIntervalDays <= 3) nextInterval = 7
    else if (currentIntervalDays <= 7) nextInterval = 21
    else nextInterval = Math.round(currentIntervalDays * newEase)

    return {
      nextReviewDate: format(addDays(today, nextInterval), 'yyyy-MM-dd'),
      newIntervalDays: nextInterval,
      newEaseFactor: newEase,
      newStatus: nextInterval >= 30 ? 'mastered' : 'review',
    }
  }

  // 70% a 84%
  if (currentIntervalDays <= 1) nextInterval = 3
  else if (currentIntervalDays <= 3) nextInterval = 7
  else if (currentIntervalDays <= 7) nextInterval = 15
  else nextInterval = Math.round(currentIntervalDays * 1.8)

  return {
    nextReviewDate: format(addDays(today, nextInterval), 'yyyy-MM-dd'),
    newIntervalDays: nextInterval,
    newEaseFactor: currentEaseFactor,
    newStatus: 'review',
  }
}
