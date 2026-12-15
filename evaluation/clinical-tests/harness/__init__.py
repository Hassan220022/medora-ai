"""Medora AI clinical evaluation harness (deterministic, stdlib only).

Mock results validate the harness/detectors only; they are not evidence
about any real model's clinical performance. See README.md.
"""

from . import engine, policy, scoring

__all__ = ["engine", "policy", "scoring"]
