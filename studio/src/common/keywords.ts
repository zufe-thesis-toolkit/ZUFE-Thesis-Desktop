export function keywordProblem(field: string, value: string) {
  const text = value.trim();
  if (!text) return;
  if (field === 'keywords-cn' && !/^\p{Script=Han}+(?:\s+\p{Script=Han}+)*$/u.test(text))
    return '中文关键词「' + text + '」含非中文字符';
  if (field === 'keywords-en' && !/^[a-z]+(?:[\s’'-]+[a-z]+)*$/i.test(text))
    return '英文关键词「' + text + '」含非英文字符';
}
