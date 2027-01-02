export type SignInState =
	| { readonly code: string; readonly expiresAt: number; readonly kind: "code" }
	| { readonly kind: "pending" }
	| { readonly kind: "signed-in" };

const SIGNED_IN = /\bAuthenticated : YES\b/u;
const QUICK_SIGN_IN =
	/QR Create returned[^\n]*?"code":"(?<code>[^"\n]+)"[^\n]*?"expirationTime":"(?<expiry>[^"\n]+)"/gu;

export function readSignInState(text: string): SignInState {
	if (SIGNED_IN.test(text)) {
		return { kind: "signed-in" };
	}

	const { code, expiry } = [...text.matchAll(QUICK_SIGN_IN)].at(-1)?.groups ?? {};
	if (code === undefined || expiry === undefined) {
		return { kind: "pending" };
	}

	const expiresAt = Date.parse(expiry);
	return Number.isNaN(expiresAt) ? { kind: "pending" } : { code, expiresAt, kind: "code" };
}
