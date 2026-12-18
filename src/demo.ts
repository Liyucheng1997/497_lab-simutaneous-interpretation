import type { Reply } from './types';
export const demoLines = [
  { speaker: 0, language: 'it', text: 'Buonasera! Avete già prenotato un tavolo?', zh: '晚上好！请问你们已经预订座位了吗？' },
  { speaker: 1, language: 'en', text: 'The terrace has a lovely view. Would you prefer to sit outside?', zh: '露台的景色很美。你们想坐在外面吗？' },
  { speaker: 0, language: 'it', text: 'Oggi lo chef consiglia il risotto ai funghi e la pasta fresca.', zh: '今天主厨推荐蘑菇烩饭和手工鲜意面。' },
  { speaker: 1, language: 'en', text: 'Do you have any food allergies we should know about?', zh: '请问你有什么需要我们注意的食物过敏吗？' },
];
export const demoReplies: Reply[][] = [
  [{ tone: '自然回应', zh: '还没有，请问现在有两个人的位置吗？', text: 'Non ancora. Avete un tavolo per due?', language: 'it' }, { tone: '礼貌一点', zh: '您好，我们没有预订，请问还有空位吗？', text: 'Buonasera, non abbiamo prenotato. Ci sarebbe un tavolo libero?', language: 'it' }, { tone: '简短直接', zh: '没有预订，两位。', text: 'Nessuna prenotazione, siamo in due.', language: 'it' }],
  [{ tone: '自然回应', zh: '露台听起来不错，我们可以先看一下吗？', text: 'The terrace sounds lovely. Could we take a look first?', language: 'en' }, { tone: '礼貌一点', zh: '谢谢您的推荐，请问露台还有位置吗？', text: 'Thank you for the suggestion. Is there a table available on the terrace?', language: 'en' }, { tone: '简短直接', zh: '我们可以看看露台吗？', text: 'Could we see the terrace?', language: 'en' }],
  [{ tone: '自然回应', zh: '听起来很棒！蘑菇烩饭里有哪些食材？', text: 'Sembra ottimo! Quali ingredienti ci sono nel risotto ai funghi?', language: 'it' }, { tone: '礼貌一点', zh: '谢谢推荐，可以介绍一下这两道菜吗？', text: 'Grazie del consiglio. Potrebbe descrivere questi due piatti?', language: 'it' }, { tone: '简短直接', zh: '烩饭里有什么？', text: 'Cosa c’è nel risotto?', language: 'it' }],
  [{ tone: '自然回应', zh: '我想先确认一下菜里的食材。', text: 'I’d like to check the ingredients first.', language: 'en' }, { tone: '礼貌一点', zh: '谢谢您的提醒，可以给我看看过敏原信息吗？', text: 'Thank you for asking. Could I see the allergen information, please?', language: 'en' }, { tone: '简短直接', zh: '可以看看过敏原菜单吗？', text: 'May I see the allergen menu?', language: 'en' }],
];
