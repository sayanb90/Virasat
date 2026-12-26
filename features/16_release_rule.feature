Feature: Releasing an Owner's notes
  As an Owner
  I want my notes to reach my family only when someone outside the family
  and someone inside it both say I have died, and I have had time to object
  So that no single person, legaCrypt included, can make it happen

  # The Owner's decisions of 5 December 2026 (the Authentication design page (Notion) §7):
  # a Witness AND a Beneficiary confirm, then 21 days pass with the Owner
  # warned throughout. The code that opens the PDFs is split three ways, so
  # this is enforced by the cryptography as well as by these rules.

  Background:
    Given an Owner "ramesh@example.com" with Witnesses "priya, rahul" and Beneficiaries "anita, arjun"
    And each Beneficiary has a family copy locked with the Owner's code

  Scenario: Both Witnesses together are not enough
    When Witness "priya" confirms the Owner has died
    And Witness "rahul" confirms the Owner has died
    And 40 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    And legaCrypt should hold no Witness or Beneficiary piece

  Scenario: Every Beneficiary together is not enough
    When Beneficiary "anita" confirms the Owner has died
    And Beneficiary "arjun" confirms the Owner has died
    And 40 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes

  Scenario: The first to confirm asks the other side
    When Witness "priya" confirms the Owner has died
    Then "anita@example.com" should have been asked to confirm too
    And "arjun@example.com" should have been asked to confirm too
    And "rahul@example.com" should not have been asked to confirm
    And the Owner should have been warned 1 time

  Scenario: A Witness and a Beneficiary, then 21 days, and the notes go out
    When Witness "rahul" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 20 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    When 1 day goes by with the check-in job running daily
    Then "anita@example.com" should have received the notes and then, separately, the code
    And "arjun@example.com" should have received the notes and then, separately, the code
    And "priya@example.com" should not have received the notes or the code
    And legaCrypt should hold no Witness or Beneficiary piece, nor its own

  Scenario: The Owner is warned throughout the 21 days, on every channel
    When Witness "priya" confirms the Owner has died
    And Beneficiary "arjun" confirms the Owner has died
    And 20 days go by with the check-in job running daily
    Then the Owner should have been warned on days 0, 7, 14, 18 and 20 of the wait

  Scenario: Nothing is called sent while a Beneficiary's copy is missing
    Given the Owner has a note for everyone
    And "arjun" has no family copy
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 40 days go by with the check-in job running daily
    Then "anita@example.com" should have received the notes and then, separately, the code
    And "arjun@example.com" should not have received the notes or the code
    And "arjun@example.com" should have been told their copy is not here yet
    And the release should still be open, with every piece kept
    When the Owner's phone makes the copy for "arjun"
    And 8 days go by with the check-in job running daily
    Then "arjun@example.com" should have received the notes and then, separately, the code
    And "anita@example.com" should have received the notes and then, separately, the code
    And legaCrypt should hold no Witness or Beneficiary piece, nor its own

  Scenario: A copy made before the newest code can still be opened
    Given the Owner has a note for everyone
    And the Owner's phone made a new code but not yet the new copies
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 21 days go by with the check-in job running daily
    Then "anita@example.com" should have received the notes and then, separately, the code

  Scenario: The 21 days wait for a warning that was really sent
    Given the server only prints its phone alerts and its email to the Owner is refused
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 40 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    And the 21 days should not have started
    When email to the Owner works again
    And 21 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    When 1 day goes by with the check-in job running daily
    Then "anita@example.com" should have received the notes and then, separately, the code

  Scenario: The Owner is told when a Beneficiary does not have the newest copy
    Given the Owner has a note for everyone
    And everyone has been sent their email
    Then the Owner should be told nothing is missing
    When the Owner changes the note
    Then the Owner should be told a copy is missing
    When the Owner's phone makes the copy for "anita"
    Then the Owner should be told a copy is missing
    When the Owner's phone makes the copy for "arjun"
    Then the Owner should be told nothing is missing

  Scenario: Notes with many large photos still reach the family
    Given "anita" has notes with 8 photos of 4 MB each
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 21 days go by with the check-in job running daily
    Then "anita@example.com" should have received 8 photos in PDFs that fit an email, and one code

  Scenario: A copy of the database taken during the 21 days opens nothing
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    Then legaCrypt should hold no Witness or Beneficiary piece that can be read
    And the code should not be made from anything stored

  Scenario: The key that protects the pieces is lost, and the family still gets the notes
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And the server loses the key that protects the pieces
    And 21 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    And "priya@example.com" should have been asked to confirm again
    And "anita@example.com" should have been asked to confirm again
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 1 day goes by with the check-in job running daily
    Then "arjun@example.com" should have received the notes and then, separately, the code

  Scenario Outline: The Owner can stop it at any point before the notes go
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And <days> days go by with the check-in job running daily
    And the Owner <stops it>
    And 30 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    And legaCrypt should hold no Witness or Beneficiary piece
    And "priya@example.com" should have been told the Owner is well

    Examples:
      | days | stops it                          |
      | 0    | checks in                         |
      | 10   | taps "I am here" in the warning   |
      | 20   | checks in                         |
      | 20   | makes a new code                  |

  Scenario: A confirmation needs the emailed code and the right piece
    When Witness "priya" tries to confirm with a wrong emailed code
    And Witness "priya" tries to confirm with the Beneficiaries' piece
    And Beneficiary "anita" tries to confirm with a piece from an old email
    Then no release should have started

  Scenario: Too few people to release raises an alarm to the Owner
    Given an Owner "joseph@example.com" with Witnesses "" and Beneficiaries "mary"
    Then the Owner should be told a Witness is missing
    When the Owner names Witness "imran" and sends them their email
    Then the Owner should be told nothing is missing
    When the Owner removes Witness "imran"
    Then the Owner should be told a Witness is missing

  # Silence only means something while our emails arrive.
  Scenario: The notes do not go out while our emails to the Owner bounce
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And the provider reports that our last email to the Owner bounced
    And 60 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    And the release should be on hold

  Scenario: When an email reaches the Owner again, they get all 21 days
    When Witness "priya" confirms the Owner has died
    And Beneficiary "anita" confirms the Owner has died
    And 15 days go by with the check-in job running daily
    And the provider reports that our last email to the Owner bounced
    And 10 days go by with the check-in job running daily
    And the provider reports that our last email to the Owner arrived
    And 21 days go by with the check-in job running daily
    Then nobody should have received the Owner's notes
    When 1 day goes by with the check-in job running daily
    Then "anita@example.com" should have received the notes and then, separately, the code

  Scenario: People are asked to check on an Owner we cannot reach, without calling it silence
    Given our emails to the Owner bounce
    When 365 days go by with the check-in job running daily
    Then "priya@example.com" should have been told we cannot reach the Owner
    And nobody should have received the Owner's notes
