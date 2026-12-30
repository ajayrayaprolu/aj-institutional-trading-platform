export interface CredentialStatus {
  configured: boolean;
  maskedHint?: string;
}

/** Secret values are write-only from the browser; never returned by the API. */
export interface CredentialWrite {
  apiKey: string;
}
