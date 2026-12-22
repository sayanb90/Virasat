Feature: What an account may do when payment and liveness disagree
  As an Owner
  I want a lapsed payment never to cost me my notes or stop my family being told
  So that the product still works at the moment it is needed

  # The five invariants of the Release, entitlement and billing plan (Notion,
  # section 4). The governing principle: uncertainty always resolves to hold.
  # Never delete, never release on a guess.

  Scenario: Non-payment never deletes data (invariant 1)
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is silent
    Then the account should be "preserved"
    And its notes should be kept
    And a deletion should never have been requested

  Scenario: Non-payment never stops an escalation or a release (invariant 2)
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is still checking in
    And the Owner then stops checking in
    Then the account should be "preserved"
    And the escalation should still run
    And a release should still be possible

  Scenario: A release never fires on a timer alone (invariant 3)
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is silent
    And a release is reported with no Witness, no Beneficiary and no warning to the Owner
    Then the account should be "preserved"

  Scenario: A release needs a Witness, a Beneficiary and a warned Owner
    Given an account that has been paying
    When a release is reported with a Witness, a Beneficiary and the Owner warned
    Then the account should be "released"

  Scenario: Billing stops when the account is preserved (invariant 4)
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is silent
    Then no more payments should be attempted

  Scenario: Billing stops when the notes are released (invariant 4)
    Given an account that has been paying
    When a release is reported with a Witness, a Beneficiary and the Owner warned
    Then no more payments should be attempted

  Scenario: The Owner's veto wins while the account is preserved (invariant 5)
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is silent
    And the Owner shows they are alive
    Then the account should be "grace"
    And a release should still be possible

  Scenario: Not knowing whether the Owner is silent holds
    Given an account that has been paying
    When the payment fails
    And the reminders run out and nobody can tell if the Owner is checking in
    Then the account should be "preserved"

  Scenario: Silence on its own never says the Owner is finished
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is still checking in
    And the Owner then stops checking in
    Then the account should be "preserved"
    But the account should not be "archived"

  Scenario: A person saying the Owner is alive and finished archives a lapsed account
    Given an account that has been paying
    When the payment fails
    And the reminders run out while the Owner is still checking in
    And the Owner's Witness says the Owner is alive and finished
    Then the account should be "archived"
    And a release should not be possible

  Scenario: A lifetime purchase cannot lapse
    Given an account with a lifetime purchase
    When the payment fails
    And the reminders run out while the Owner is silent
    Then the account should be "active"
