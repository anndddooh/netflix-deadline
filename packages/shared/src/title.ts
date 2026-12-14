/** 比較用のタイトル正規化（全角数字・括弧・記号・空白のゆれを吸収） */
export function normalizeTitle(s: string): string {
  return (s ?? '')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[（(【\[].*?[）)】\]]/g, '')
    .replace(/[\s　・･:：/／\-‐－―]/g, '')
    .toLowerCase()
    .trim();
}

interface Titled {
  title: string;
  entityType?: string | null;
}

/**
 * 一覧から消えた作品と新しく現れた作品のうち、同じ作品とみなせるものを 1 対 1 で組にする。
 * Prime は同じ作品のまま ID や「(字幕版)」「【お試し無料】」等の表記を差し替えることがあるため。
 * 完全一致を優先し、残りを表記ゆれを除いた題名で照合する。
 */
export function pairRenamed<M extends Titled, A extends Titled>(
  missing: readonly M[],
  added: readonly A[]
): { pairs: [M, A][]; missing: M[]; added: A[] } {
  const pairs: [M, A][] = [];
  const restMissing = [...missing];
  let restAdded = [...added];
  for (const key of [(s: string) => s, normalizeTitle]) {
    restAdded = restAdded.filter((a) => {
      const k = key(a.title);
      if (!k) return true; // 「【推しの子】」のように全体が括弧の題名は正規化で空になる
      const idx = restMissing.findIndex(
        (m) =>
          key(m.title) === k &&
          (!m.entityType || !a.entityType || m.entityType === a.entityType)
      );
      if (idx < 0) return true;
      pairs.push([restMissing.splice(idx, 1)[0]!, a]);
      return false;
    });
  }
  return { pairs, missing: restMissing, added: restAdded };
}
