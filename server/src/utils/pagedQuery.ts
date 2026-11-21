/**
 * Reads a query in pages instead of one unbounded get(). Pages follow document-id order (the
 * cursor is the last document), which Firestore serves from its automatic single-field indexes,
 * so no composite index is needed. Use it only with equality filters.
 */
export async function getAllPaged(
  query: FirebaseFirestore.Query,
  pageSize = 500
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    const page = last ? query.limit(pageSize).startAfter(last) : query.limit(pageSize);
    const snap = await page.get();
    docs.push(...snap.docs);
    if (snap.docs.length < pageSize) return docs;
    last = snap.docs[snap.docs.length - 1];
  }
}
