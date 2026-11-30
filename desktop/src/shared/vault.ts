// Where the person's secrets live: on this computer, or in a vault of theirs
// (spec/mine-vault.md). The window sees this much and nothing secret.

export type VaultState = {
  /** The vault mine uses, if any. */
  paired: { name: string; url: string; host: string } | null
  /** Waiting for the person to approve this computer in the vault's page. code: what both show, to compare. */
  pairing: { name: string; url: string; code: string } | null
  error?: string
}

/** The vault mine ships, ready to deploy to the person's own Cloudflare account. */
export const VAULT_DEPLOY_URL = 'https://deploy.workers.cloudflare.com/?url=https://github.com/tinolaomahei/mine/tree/main/vault'
