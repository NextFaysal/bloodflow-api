import { BloodGroup, UrgencyLevel, UserRole } from '@prisma/client';
import { AiUrgencyService } from './ai-urgency.service';

const adminActor = {
  sub: 'admin-1',
  email: 'admin@example.com',
  role: UserRole.SUPER_ADMIN,
};

function createOpenAiMock(enabled = false, nlpScore = 0.95) {
  return {
    isEnabled: jest.fn(() => enabled),
    chatWithFallback: jest.fn(async (_messages, _fallback, parser) =>
      parser(
        JSON.stringify({
          score: nlpScore,
          level: 'CRITICAL',
          reason: 'Emergency hemorrhage with ICU admission.',
          keywords: ['hemorrhage', 'icu'],
        }),
      ),
    ),
  };
}

describe('AiUrgencyService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-04-28T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calculates rule-based critical urgency for rare urgent near-term requests', async () => {
    const openAi = createOpenAiMock(false);
    const service = new AiUrgencyService({} as never, openAi as never);

    const result = await service.preview(
      {
        blood: BloodGroup.O_NEG,
        quantity: 3,
        dateTime: '2026-04-28T01:00:00.000Z',
        urgencyLevel: UrgencyLevel.URGENT,
        patientProblem: 'Road accident with heavy bleeding',
      },
      adminActor,
    );

    expect(result.score).toBe(1);
    expect(result.finalLevel).toBe(UrgencyLevel.CRITICAL);
    expect(result.modelName).toBe('rules-v1');
    expect(result.nlpAnalysis).toBeNull();
    expect(openAi.chatWithFallback).not.toHaveBeenCalled();
  });

  it('combines OpenAI NLP analysis when enabled', async () => {
    const openAi = createOpenAiMock(true, 0.9);
    const service = new AiUrgencyService({} as never, openAi as never);

    const result = await service.preview(
      {
        blood: BloodGroup.A_POS,
        quantity: 1,
        dateTime: '2026-04-29T12:00:00.000Z',
        urgencyLevel: UrgencyLevel.NORMAL,
        patientProblem: 'ICU patient with hemorrhage',
      },
      adminActor,
    );

    expect(result.rulesScore).toBe(0.475);
    expect(result.score).toBe(0.645);
    expect(result.finalLevel).toBe(UrgencyLevel.URGENT);
    expect(result.modelName).toBe('rules-v1+openai-nlp');
    expect(result.nlpAnalysis).toMatchObject({
      score: 0.9,
      level: UrgencyLevel.CRITICAL,
      keywords: ['hemorrhage', 'icu'],
    });
  });
});
