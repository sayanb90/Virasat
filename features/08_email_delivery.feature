Feature: Email delivery
  As a legaCrypt user
  I want the people I named to actually be told when something happens
  And I never want an email to carry the key to my vault

  # An email that carries the key IS the vault: plaintext between providers,
  # permanent in two inboxes, and the most commonly breached thing a person
  # owns. This is the scenario that must never be weakened.
  Scenario Outline: No template carries key, passphrase or note material
    Given an email built from the "<template>" template
    Then the message should not contain the master key
    And the message should not contain the recovery key
    And the message should not contain the passphrase
    And the message should not contain the note body
    And the message should contain nothing shaped like a secret
    And the message should have a plain text part

    Examples:
      | template           |
      | gentle             |
      | urgent             |
      | critical           |
      | billing-concern    |
      | check-on-owner     |
      | check-on-owner-unreachable |
      | confirm-other-side |
      | release-warning    |
      | release-stopped    |
      | family-pdf         |
      | handover-code      |
      | code               |
      | already-signed-up |
      | new-device        |
      | password-changed  |
      | recovery-started  |

  # The one exception to the rule above (lib/email/templates.ts): at release,
  # each Beneficiary gets their notes as a locked PDF and, in a separate email,
  # the code that opens it. Neither email is any use without the other.
  Scenario: The notes and the code that opens them never travel in the same email
    Given an email built from the "family-pdf" template
    Then the message should not contain the handover code
    And the message should not contain the note body
    And the message should carry one PDF, and say the code comes separately
    Given an email built from the "handover-code" template
    Then the message should carry no attachment
    And the message should contain the handover code and nothing of the notes

  Scenario Outline: Only the code email carries the handover code
    Given an email built from the "<template>" template
    Then the message should not contain the handover code
    And the message should carry no attachment

    Examples:
      | template           |
      | check-on-owner     |
      | check-on-owner-unreachable |
      | confirm-other-side |
      | release-warning    |
      | release-stopped    |

  Scenario: The ladder speaks plainly, with no engineering words
    Given an email built from the "critical" template
    Then the message should avoid the words "dead man's switch, escalation, cryptographic, payload, ciphertext"

  Scenario: The warning to the Owner carries a link that stops the release
    Given an email built from the "release-warning" template
    Then the message should contain a link to stop it

  # The ladder is recomputed from elapsed days on every read of the heartbeat,
  # so without a ledger a user would receive the whole ladder again on every
  # page load.
  Scenario: The same message is never sent twice
    Given a console mailer with an empty outbox
    When the same message is sent three times
    Then only one email should have left the building
    And the outbox should hold 1 entry

  Scenario: A failed send stays retryable
    Given a mailer whose driver is not configured
    When the same message is sent twice
    Then both attempts should be recorded as failures
    And the message should still be retryable

  Scenario: An unknown driver name is reported rather than silently ignored
    Given the email driver is set to "smoke-signals"
    Then the mailer should report that it is not ready
    And the reason should name the valid drivers
