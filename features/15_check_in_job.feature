Feature: The check-in job
  As an Owner who has not opened the app for a while
  I want reminders to arrive on their own, on the day each one is due
  And never a pile of them at once

  Background:
    Given an Owner "asha@example.com" who checked in today

  Scenario: A healthy Owner is left alone
    When 100 days go by with the job running daily
    Then "asha@example.com" should have been sent 0 reminders

  Scenario: Every reminder of a year arrives once, on its day
    When 364 days go by with the job running daily
    Then "asha@example.com" should have been sent one reminder per step of the ladder
    And no reminder should have been skipped

  Scenario: An Owner first seen late gets one reminder, not a burst
    Given the job has not run since the Owner's check-in
    When 340 days go by and the job runs once
    Then "asha@example.com" should have been sent 1 reminder
    And the earlier reminders should be recorded as skipped

  Scenario: Running twice on the same day sends nothing new
    When 300 days go by and the job runs once
    And the job runs again the same day
    Then "asha@example.com" should have been sent 1 reminder

  Scenario: Nothing is sent while the Owner is away
    When the Owner pauses for 60 days
    And 320 days go by with the job running daily
    Then "asha@example.com" should have been sent 0 reminders
