import CryptoKit
import Foundation

enum T3DpopKeys {
  static func generate() -> Data {
    let key = P256.Signing.PrivateKey()
    return key.rawRepresentation + key.publicKey.x963Representation
  }

  static func matches(privateKey: Data, publicKey: Data) throws -> Bool {
    try P256.Signing.PrivateKey(rawRepresentation: privateKey).publicKey.x963Representation == publicKey
  }

  static func sign(privateKey: Data, signingInput: Data) throws -> Data {
    try P256.Signing.PrivateKey(rawRepresentation: privateKey).signature(for: signingInput).rawRepresentation
  }
}
