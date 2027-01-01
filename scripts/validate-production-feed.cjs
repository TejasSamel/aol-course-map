'use strict';
const fs = require('node:fs');
function isValidCourseFeed(data) {
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const identity = value => (typeof value === "string" && value.trim().length > 0) ||
    (typeof value === "number" && Number.isFinite(value) && value !== 0);
  const text = value => typeof value === "string" && value.trim().length > 0;
  const optionalText = (row, fields) => fields.every(key =>
    row[key] == null || typeof row[key] === "string");
  const coordinate = (value, limit) => value == null || value === "" ||
    ((typeof value === "number" || (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim()))) &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit);
  const date = value => {
    if (typeof value !== "string") return false;
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?)?$/.exec(value);
    const display = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(value);
    if (!iso && !display) return false;
    const year = Number(iso ? iso[1] : display[3]);
    const month = iso ? Number(iso[2]) : ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(display[2].toLowerCase()) + 1;
    const day = Number(iso ? iso[3] : display[1]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return year >= 2000 && parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
  };
  const optionalDate = value => value == null || value === "" || date(value);
  if (!object(data) || data.schema_version !== 1 ||
      !Array.isArray(data.courses) || !data.courses.length ||
      !Array.isArray(data.ashram_programmes?.records) || !data.ashram_programmes.records.length ||
      !Array.isArray(data.ashrams) || !data.ashrams.length ||
      !object(data.counts) || data.counts.regular !== data.courses.length ||
      data.counts.ashram !== data.ashram_programmes.records.length ||
      data.counts.total !== data.courses.length + data.ashram_programmes.records.length) return false;
  return data.courses.every(row => object(row) && [row.course_id, row.id, row.sao_id].some(identity) &&
    optionalText(row, ["title", "teachers", "address", "register_url", "ashram_programs_url"]) &&
    coordinate(row.final_map_latitude, 90) && coordinate(row.final_map_longitude, 180) &&
    optionalDate(row.start_date) && optionalDate(row.end_date)) &&
    data.ashram_programmes.records.every(row => object(row) && identity(row.record_id) &&
      identity(row.event_id) && text(row.ashram_name) && object(row.course_dates) &&
      date(row.course_dates.start) && date(row.course_dates.end) &&
      optionalText(row, ["title", "course_name", "registration_link", "registration_url", "register_url", "accommodation_url"])) &&
    data.ashrams.every(row => object(row) && text(row.name) &&
      coordinate(row.latitude, 90) && coordinate(row.longitude, 180) &&
      optionalText(row, ["programs_url"]));
}


function validateTransition(previous, next) {
  if (!isValidCourseFeed(previous)) throw Error('Existing production feed is invalid; manual review required');
  if (!isValidCourseFeed(next)) throw Error('Candidate feed violates schema v1');
  for (const key of ['regular', 'ashram']) {
    if (next.counts[key] * 10 < previous.counts[key] * 7)
      throw Error(key + ' count fell by >30%; refusing publication');
  }
  const oldStamp = previous.ashram_source_updated_at;
  const newStamp = next.ashram_source_updated_at;
  if (oldStamp && (!newStamp || !Number.isFinite(Date.parse(newStamp)) || Date.parse(newStamp) < Date.parse(oldStamp)))
    throw Error('Ashram source timestamp moved backwards');
  return next.counts;
}
if (require.main === module) {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/validate-production-feed.cjs OLD NEW');
  const previous = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const next = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  console.log(JSON.stringify(validateTransition(previous, next)));
}
module.exports = {isValidCourseFeed, validateTransition};
