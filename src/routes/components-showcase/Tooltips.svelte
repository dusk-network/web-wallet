<script>
  import { Tooltip } from "@duskit/components";
</script>

<section>
  <span
    data-tooltip-id="showcase-tooltip"
    data-tooltip-text="Some tooltip text"
    data-tooltip-place="right"
    tabIndex="0"
  >
    Tooltip on the right
  </span>
  <span
    data-tooltip-id="showcase-tooltip"
    data-tooltip-text="Some tooltip text"
    data-tooltip-place="bottom"
    tabIndex="0"
  >
    Tooltip below
  </span>
  <span
    data-tooltip-id="showcase-tooltip"
    data-tooltip-text="Some tooltip text"
    tabIndex="0"
  >
    Tooltip above
  </span>
  <span
    data-tooltip-id="showcase-tooltip"
    data-tooltip-text="Some tooltip text"
    data-tooltip-place="left"
    tabIndex="0"
  >
    Tooltip on the left
  </span>
</section>
<Tooltip id="showcase-tooltip" />
