/** Stands in for the parts of the Studio a shared book does not have. */
export const PdfDialog = (_: { onClose(): void }) => null;
export const ShareDialog = (_: { onClose(): void }) => null;
export const heicToJpeg = async (_: Blob): Promise<Blob> => { throw new Error("not here"); };
export const isHeic = async () => false;
