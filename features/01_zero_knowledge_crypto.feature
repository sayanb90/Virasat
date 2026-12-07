Feature: Zero-Knowledge Client Cryptography Specification
  As a legaCrypt vault owner
  I want client-side WebCrypto encryption for all passwords, notes, and file attachments
  So that master keys and plaintext secrets never touch the server or platform database

  Scenario: Derive Master Key K_master via PBKDF2 SHA-256 with 100,000 iterations
    Given a user passphrase "LegacryptMaster2026!#" and a salt hex "e4f81c90a1b2c3d4e5f6a7b8c9d0e1f2"
    When the WebCrypto PBKDF2 key derivation is executed
    Then a 256-bit AES-GCM Master Key K_master should be derived
    And the key should be extractable for in-memory volatile session storage

  Scenario: Encrypt and decrypt a structured vault item with AES-256-GCM
    Given a valid master key K_master
    And plaintext secret notes "Master seed phrase: apple banana cherry"
    When the payload is encrypted using AES-256-GCM with a 12-byte random IV
    Then the result should contain a ciphertext hex string and IV hex string
    And decrypting the ciphertext hex with K_master and IV hex should restore "Master seed phrase: apple banana cherry"

  # Beneficiaries hold no key pair, and the server holds no private key for
  # anyone (README defects 1 and 3). Their notes arrive as a locked PDF whose
  # code is made from three pieces: legaCrypt's, a Witness's and a Beneficiary's.
  Scenario: The handover code needs all three pieces, and nobody holds it whole
    Given a server piece, a Witness piece and a Beneficiary piece
    When the handover code is derived from all three
    Then it should be 16 capital letters and digits that a person can type
    And deriving it again from the same pieces should give the same code
    And changing any one piece should give a different code
    And leaving out any one piece should give no code at all

  # The crypto modules used to log the full salt and a 16-hex-char prefix of
  # K_master to the console on every unlock. In a shipped build that writes
  # key material into devtools and into any console-capturing error reporter,
  # and salt + key prefix is an oracle for confirming a guessed passphrase
  # offline. This scenario fails the moment a secret is logged again.
  Scenario: Deriving and using a key never writes key material to the console
    Given the console is being recorded
    And a user passphrase "LegacryptMaster2026!#" and a salt hex "e4f81c90a1b2c3d4e5f6a7b8c9d0e1f2"
    When the WebCrypto PBKDF2 key derivation is executed
    And a chest key is generated, exported and re-imported
    Then the console output should not contain the salt
    And the console output should not contain the master key
    And the console output should not contain the passphrase
    And the console output should not contain any chest key material
