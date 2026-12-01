/** Translate validated reporting operations into safe JSON and private attachment responses. */
import { RequestHandler } from "express";
import * as service from "./service";
export const mime = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  powerbi: "application/json",
};
/** Read a scoped category with bounded paging. */
export const reports: RequestHandler = async (req, res, next) => {
  try {
    res.json(await service.read(req.actor!, req.params.category, req.query));
  } catch (e) {
    next(e);
  }
};
/** Submit durable work with 202 rather than claiming immediate generation. */
export const submit: RequestHandler = async (req, res, next) => {
  try {
    res.status(202).json(await service.submit(req.actor!, req.body));
  } catch (e) {
    next(e);
  }
};
/** Return owned status without exposing storage paths. */
export const status: RequestHandler = async (req, res, next) => {
  try {
    res.json(await service.status(req.actor!, req.params.id));
  } catch (e) {
    next(e);
  }
};
/** Deliver verified bytes under a server-controlled attachment name. */
export const download: RequestHandler = async (req, res, next) => {
  try {
    const file = await service.download(req.actor!, req.params.id);
    res
      .set({
        "Content-Type": mime[file.format],
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Export-SHA256": file.checksum!,
        "Cache-Control": "private, no-store",
      })
      .send(file.bytes);
  } catch (e) {
    next(e);
  }
};
