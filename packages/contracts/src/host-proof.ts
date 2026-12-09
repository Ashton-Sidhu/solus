import { ed25519 } from '@noble/curves/ed25519.js'
import { fromBase64Url, hostProofMessage, type HealthProof } from './host-identity'



export function verifyHostProof(identityKey: string, nonce: string, hostId: string, proof: HealthProof): boolean {
  try {
    return ed25519.verify(fromBase64Url(proof.signature), hostProofMessage(nonce, hostId), fromBase64Url(identityKey))
  } catch {
    return false
  }
}
