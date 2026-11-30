/** Any istanbul report class, by its file under `istanbul-reports/lib`. */
declare module "istanbul-reports/lib/*" {
	import type { ReportBase } from "istanbul-lib-report";

	/** Report class the file exports. */
	const Report: new (options?: object) => ReportBase;
	export default Report;
}

/** Declared after the wildcard so these named members win. */
declare module "istanbul-reports/lib/html/index.js" {
	import type { Context, FileWriter, Node, ReportBase } from "istanbul-lib-report";

	/** Istanbul's html report. */
	interface HtmlReport extends ReportBase {
		/**
		 * Gives the writer the report writes its files with.
		 * @param context - Report context.
		 * @returns The file writer of the report.
		 */
		getWriter(context: Context): FileWriter;
		/**
		 * Starts the report at the root of the coverage tree.
		 * @param root - Root node of the coverage tree.
		 * @param context - Report context.
		 */
		onStart(root: Node, context: Context): void;
	}

	/** Html report class. */
	const HtmlReport: new (options?: object) => HtmlReport;
	export default HtmlReport;
}

/** Istanbul's single-page html report. */
declare module "istanbul-reports/lib/html-spa/index.js" {
	import type { Context, FileWriter, Node, ReportBase } from "istanbul-lib-report";
	import type HtmlReport from "istanbul-reports/lib/html/index.js";

	/** Istanbul's single-page html report. */
	interface HtmlSpaReport extends ReportBase {
		/**
		 * Gives the writer the report writes its files with.
		 * @param context - Report context.
		 * @returns The file writer of the report.
		 */
		getWriter(context: Context): FileWriter;
		/** Html report this report writes its per-file pages with. */
		htmlReport: HtmlReport;
		/**
		 * Starts the report at the root of the coverage tree.
		 * @param root - Root node of the coverage tree.
		 * @param context - Report context.
		 */
		onStart(root: Node, context: Context): void;
	}

	/** Single-page html report class. */
	const HtmlSpaReport: new (options?: object) => HtmlSpaReport;
	export default HtmlSpaReport;
}

/** Istanbul's lcov report, which also writes an html report. */
declare module "istanbul-reports/lib/lcov/index.js" {
	import type { ReportBase } from "istanbul-lib-report";
	import type HtmlReport from "istanbul-reports/lib/html/index.js";

	/** Istanbul's lcov report. */
	interface LcovReport extends ReportBase {
		/** Html report written beside the lcov file. */
		html: HtmlReport;
	}

	/** Lcov report class. */
	const LcovReport: new (options?: object) => LcovReport;
	export default LcovReport;
}

/** Istanbul's html assets, bundled into the CLI. */
declare module "virtual:istanbul-html-assets" {
	/** One asset file, as base64 bytes or as text. */
	type IstanbulHtmlAsset =
		| {
				/** Binary content, base64 encoded. */
				base64: string;
				/** File name of the asset. */
				name: string;
		  }
		| {
				/** File name of the asset. */
				name: string;
				/** Text content. */
				text: string;
		  };

	/** Assets of each html reporter. */
	const istanbulHtmlAssets: {
		/** Assets of the html report. */
		"html": Array<IstanbulHtmlAsset>;
		/** Assets of the single-page html report. */
		"html-spa": Array<IstanbulHtmlAsset>;
	};
	export default istanbulHtmlAssets;
}
