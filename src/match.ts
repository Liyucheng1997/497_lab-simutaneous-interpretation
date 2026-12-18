// 判断一句识别出来的话是不是“照着回复建议说的”——如果是，说话的就是用户自己。
// 只比较词，不看标点、大小写和重音符号；太短的句子不判断，免得把对方的一句 “grazie” 认成用户。
const words = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);

export function soundsLikeReply(utterance: string, offered: string[]) {
  const said = words(utterance);
  if (said.length < 3) return false;
  return offered.some(text => {
    const target = words(text);
    if (target.length < 3) return false;
    const bag = new Map<string, number>();
    for (const word of target) bag.set(word, (bag.get(word) || 0) + 1);
    let hit = 0;
    for (const word of said) { const left = bag.get(word) || 0; if (left) { hit++; bag.set(word, left - 1); } }
    // 说出来的词大多在建议里，并且覆盖了建议的大半：识别可能把一句拆成两段，所以不要求整句对上。
    return hit / said.length >= 0.75 && hit / target.length >= 0.6;
  });
}
