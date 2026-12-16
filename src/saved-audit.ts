// THE ONE READER OF A SAVED AUDIT.
//
// A saved audit says what its captures held the day it was written. They are edited, collected again and
// deleted since, and a command that published from the file as it was written gave back a rate whose
// evidence was gone. Every command that reads one, whatever it makes of it, reads it here.
import { recheckCollection } from "./collection.js";
import { refreshHumanReview } from "./human-review.js";
import { unwrapAudit } from "./standards/document.js";
import type { AuditResult } from "./types.js";
import { withholdClosures } from "./verdict-support.js";

/** The audit a document holds, against the evidence under `root` as it is now: its diagnostic, the
 *  engine's conformities and what a person decided (#271). A document that is no audit comes back as it
 *  is: whoever asked says so (`isCurrentAudit`). */
export function savedAudit(document: unknown, root?: string): AuditResult {
  const audit = unwrapAudit(document) as AuditResult;
  if (!audit?.scope || !Array.isArray(audit.criteria)) return audit;
  const collection = recheckCollection(audit, root);
  if (collection) audit.scope.collection = collection;
  withholdClosures(audit);
  refreshHumanReview(audit, root);
  return audit;
}
