/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_FailedInputs */

const en_date_field_failed = /** @type {(inputs: Date_Field_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`The date could not be read right now. Pick it in the calendar.`)
};

const de_date_field_failed = /** @type {(inputs: Date_Field_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Das Datum konnte gerade nicht gelesen werden. Wähl es im Kalender.`)
};

/**
* | output |
* | --- |
* | "The date could not be read right now. Pick it in the calendar." |
*
* @param {Date_Field_FailedInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_failed = /** @type {((inputs?: Date_Field_FailedInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_FailedInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_failed(inputs)
	return en_date_field_failed(inputs)
});