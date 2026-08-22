import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExamSubmission, normalizeExam } from '../src/model-provider.mjs';

const questions = [
  { question: '简述人工智能、生成式AI与智能体的层级关系。', answer: '人工智能包含生成式AI，智能体基于生成式AI构建。', reference: '人工智能是总称，生成式AI是其分支，智能体是其高阶应用。' },
  { question: '对比RNN/LSTM，简述Transformer两大核心优势。', answer: '（未作答）', reference: '并行计算与长距离依赖建模。' },
  { question: '从参数、数据、能力三维度定义大语言模型。', answer: '（作答含图片/音频，未提取到文字）', reference: '' },
  { question: '说明预训练、SFT、RLHF各自解决的核心问题。', answer: '预训练解决知识储备，SFT解决指令遵循，RLHF解决对齐偏好。', reference: '' },
  { question: '说明LLM、RAG、Tool、Memory、Human in the Loop的作用。', answer: 'LLM是大脑，RAG查知识库，Tool调接口，Memory存上下文，人工介入兜底。', reference: '' },
  { question: '简述temperature与top_p的区别及不建议同时大幅调整的原因。', answer: 'temperature缩放整体概率，top_p截断候选词集，同调会互相干扰。', reference: '' },
  { question: '写一段结构化提示词。', answer: '角色：学业规划导师；任务：制定7天复习计划；输出格式：表格。', reference: '' },
  { question: '解释Prompt、Context、Harness、Loop并说明为何层层叠加。', answer: 'Prompt下指令，Context补信息，Harness调工具，Loop循环迭代。', reference: '' }
];

test('exam fallback: unanswered questions get 0, unverifiable media flags review', async () => {
  const result = await evaluateExamSubmission({ rubric: '未作答0分、写了不对2分、缺失3分、接近5分。', answers: questions, model: {} });
  assert.equal(result.items.length, 8);
  assert.equal(result.items[1].score, 0);          // 未作答
  assert.equal(result.items[2].requiresReview, true); // 图片/音频无法核验
  assert.equal(result.requiresReview, true);
  assert.equal(result.total, result.items.reduce((sum, item) => sum + item.score, 0));
});

test('exam fallback never fabricates a grade for unreadable media', async () => {
  const result = await evaluateExamSubmission({ rubric: 'strict', answers: questions.slice(2, 3), model: {} });
  assert.match(result.items[0].comment, /核验|复核/);
});

test('normalizeExam clamps scores to 0..5 integers', () => {
  const result = normalizeExam({ answers: [
    { question: 1, score: 9, comment: '超出上限' },
    { question: 2, score: -3, comment: '低于下限' },
    { question: 3, score: 3.6, comment: '取整' }
  ] }, questions.slice(0, 3));
  assert.deepEqual(result.items.map(item => item.score), [5, 0, 4]);
});

test('normalizeExam carries requiresReview flag through', () => {
  const result = normalizeExam({ answers: [{ question: 1, score: 2, comment: '无法核验', requiresReview: true }] }, questions.slice(0, 1));
  assert.equal(result.items[0].requiresReview, true);
  assert.equal(result.requiresReview, true);
  assert.equal(result.grade, '需复核');
});