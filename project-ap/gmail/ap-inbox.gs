/**
 * Project AP - Alan Peter: Gmail inbox script (free, runs inside Google).
 *
 * Install once, signed in as the AP inbox (bringit.storemanager@gmail.com):
 *   1. Go to script.google.com > New project. Name it "AP Inbox".
 *   2. Paste this whole file over the sample code. Save.
 *   3. Project Settings > Time zone: (GMT-05:00) Eastern Time.
 *   4. Pick "apInstall" in the function menu and click Run. Allow the access Google asks for.
 * After that it runs every hour on its own.
 *
 * What it does:
 *   - Finds new emails with report attachments (CSV, Excel, PDF).
 *   - Saves each attachment to Google Drive: "Project AP - Reports/<Monday of the week>/<file name>".
 *     The week is the week of the business day the report covers (the day before the email arrived).
 *   - Writes one line per saved file to "_received.csv" in that week's folder (when, from, subject, file),
 *     so AP can tell which reports came in and which are missing.
 *   - Labels the email "AP/Saved" so it's never saved twice. Nothing is deleted or moved in Gmail.
 */

var AP = {
  ROOT_FOLDER: 'Project AP - Reports',
  SAVED_LABEL: 'AP/Saved',
  SEARCH: 'has:attachment -label:AP/Saved newer_than:30d',
  TIME_ZONE: 'America/New_York',
  REPORT_FILE: /\.(csv|xlsx|xls|pdf)$/i,
  MAX_THREADS: 50,
};

/** "2026-12-07" (email date) -> "2026-11-30": Monday of the week holding the day before. */
function apWeekStart(ymd) {
  var p = ymd.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  d.setUTCDate(d.getUTCDate() - 1);
  var back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** Drive-safe file name. */
function apSafeName(name) {
  return String(name || 'attachment').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
}

/** One CSV line, quoted. */
function apCsvLine(cells) {
  return cells.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',') + '\n';
}

function apFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** Saves the blob unless the same name and size is already there; a different file with the same name gets " (2)". */
function apSaveBlob(folder, blob) {
  var name = apSafeName(blob.getName());
  var size = blob.getBytes().length;
  var base = name.replace(/(\.[^.]+)$/, '');
  var ext = name.slice(base.length);
  for (var n = 1; n < 50; n++) {
    var candidate = n === 1 ? name : base + ' (' + n + ')' + ext;
    var it = folder.getFilesByName(candidate);
    if (!it.hasNext()) { folder.createFile(blob.setName(candidate)); return candidate; }
    if (it.next().getSize() === size) return null; // already saved
  }
  return null;
}

function apAppendLog(folder, line) {
  var it = folder.getFilesByName('_received.csv');
  if (it.hasNext()) {
    var f = it.next();
    f.setContent(f.getBlob().getDataAsString() + line);
  } else {
    folder.createFile('_received.csv', apCsvLine(['received', 'from', 'subject', 'file']) + line, 'text/csv');
  }
}

/** Runs every hour. */
function apSaveReports() {
  var root = apFolder(DriveApp.getRootFolder(), AP.ROOT_FOLDER);
  var label = GmailApp.getUserLabelByName(AP.SAVED_LABEL) || GmailApp.createLabel(AP.SAVED_LABEL);
  var threads = GmailApp.search(AP.SEARCH, 0, AP.MAX_THREADS);
  var saved = 0;
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      var when = msg.getDate();
      var ymd = Utilities.formatDate(when, AP.TIME_ZONE, 'yyyy-MM-dd');
      var stamp = Utilities.formatDate(when, AP.TIME_ZONE, 'yyyy-MM-dd HH:mm');
      var week = apFolder(root, apWeekStart(ymd));
      msg.getAttachments({ includeInlineImages: false }).forEach(function (a) {
        if (!AP.REPORT_FILE.test(a.getName())) return;
        var name = apSaveBlob(week, a.copyBlob().setName(a.getName()));
        if (name) { apAppendLog(week, apCsvLine([stamp, msg.getFrom(), msg.getSubject(), name])); saved++; }
      });
    });
    thread.addLabel(label);
  });
  Logger.log('AP saved ' + saved + ' report file(s) from ' + threads.length + ' email thread(s).');
  return saved;
}

/** Run once by hand: creates the hourly schedule (and removes an older one). */
function apInstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'apSaveReports') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('apSaveReports').timeBased().everyHours(1).create();
  apSaveReports();
}
