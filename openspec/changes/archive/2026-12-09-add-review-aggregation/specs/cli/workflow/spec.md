# Spec Delta

## ADDED Requirements

### Requirement: Send clusters to the build

When a review step ends with findings and has clusters, the feedback a workflow sends to the next build SHALL list the clusters with their causes, fix directions and member findings.

#### Scenario: Clustered feedback

- **WHEN** a review step with clusters routes `findings` to a feedback build
- **THEN** the build's feedback lists each cluster before its member findings
