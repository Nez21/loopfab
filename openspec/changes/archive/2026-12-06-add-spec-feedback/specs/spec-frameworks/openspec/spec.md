# Spec Delta

## ADDED Requirements

### Requirement: Revise an OpenSpec change from feedback

The OpenSpec revision prompt SHALL ask the planner to revise `openspec/changes/<id>/` in place, using EGM resolve to assess the feedback, keeping agreed scope unless the user decides otherwise, and validating the change before handing it back. It SHALL NOT ask the planner to implement or archive the change.

#### Scenario: Build failure feedback

- **WHEN** the station revises change `add-farewell` with a failed check
- **THEN** the prompt names `openspec/changes/add-farewell/`, the feedback, the issue and the EGM resolve skill
